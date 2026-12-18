import type { Cleaner, KrispVoiceIsolation } from "./krisp";
import type { SpeechModel, VoiceStream } from "./voice-gate";
/**
 * CallEngine: one phone call. Generalised from Edcruiter's interviewEngine turn loop (STT -> chat streamed -> TTS
 * sentence by sentence), but driven by raw 16 kHz 16-bit frames with VAD and barge-in instead of browser uploads, and
 * working for any tenant agent. Transport-agnostic: the WebSocket glue lives in server.ts.
 */
import { englishNumbers, sayNames } from "./numbers";
import {
  CARTESIA_PREFIX, ELEVEN_PREFIX, INWORLD_PREFIX, flashVoiceFor, isOptOut, mentionsRecording, KOYAL_PREFIX, MULTI_PREFIX, SARVAM_DEFAULT_VOICE_ID, UNCLEAR, voiceForLanguage,
  type CallContext, type ConversationResult, type Turn,
} from "@botbricks/channels";
import {
  costOf, emptyUsage, pcmToBytes, llmRupees, rateCard, TurnDetector,
  type ChatMessage, type RateCard, type SttStreamSession, type TokenUsage, type TtsStreamSession, type Usage, type VoiceProviders,
} from "@botbricks/voice-engine";
import { extractFromTranscript } from "./extract";
import { dropAcknowledgement, greetingLanguage, isGoAhead, leavesChosen, nextLanguage, spokenTelugu, preferredLanguage, requestedLanguage, romanIndic, scriptLanguage } from "./language";
import { Player, type LiveAudio } from "./player";
import { CHARS_PER_SECOND, cutSpoken, INTERRUPT_WORDS, isBackchannel, looksUnfinished, realWords } from "./turns";
import { buildSystemPrompt, CLOSING, LANG_NAME, langCode, voiceLangCode, noticePending, openingLine, RECORDED, OPT_OUT_CONFIRM, pick, REPEAT, STILL_THERE, voicemailMessage } from "./prompt";

export const RATE = 16000;

export interface CallTransport {
  sendFrame(frame: Uint8Array): void;
  /** Tell the far end to discard audio it has buffered (Plivo clearAudio). */
  clearAudio(): void;
  /** Engine-initiated hangup. */
  hangup(): void;
}
export interface EngineConfig {
  silenceTimeoutSec: number; maxSilences: number; bargeInMs: number; wrapUpGraceMs: number;
  /** Shortest sound treated as speech, and the least time between two "say that again" prompts. */
  minSpeechMs: number; sorryGapMs: number; /** Quiet after which the person is taken to have finished. */ endSilenceMs: number;
  /** A reply with nothing to say after this long is given up and asked for again. */ replyTimeoutMs: number;
  /** After a short noise cut the agent off, how long to wait before checking the person is there. */ afterNoiseMs: number;
  /** For an agent with smart turn-taking: the extra wait after something that sounds unfinished. */ holdMs: number;
  /** How long to wait for the person's "Hello" before the opening line (0: speak at once). */ helloWaitMs?: number;
  /** Speech under this share of the person's own level is someone else in the room (0: off). */ nearVoice?: number;
  /** The AI voice check and the closeness check: "on" acts on them, "shadow" only counts what they would have stopped. */ filters?: "on" | "shadow";
}
export const DEFAULT_ENGINE_CONFIG: EngineConfig = { silenceTimeoutSec: 9, maxSilences: 2, bargeInMs: 250, wrapUpGraceMs: 15_000, minSpeechMs: 180, sorryGapMs: 8_000, endSilenceMs: 450, replyTimeoutMs: 5_000, afterNoiseMs: 2_500, holdMs: 900 };

export type EndReason = "agent_end" | "opt_out" | "max_duration" | "silence" | "remote_hangup" | "voicemail" | "error";
export interface CallEnd { result: ConversationResult; doNotContact: boolean; reason: EndReason }

const SENTENCE_END = /([.!?।]["')\]]?)(\s+|$)/;
const TAG = /\[(END|DNC)\]/gi;
const VOICEMAIL = /(leave (a |your )?message (after|at) the|after the (tone|beep)|(person|number|subscriber) you (are|have) (calling|called|dialled|dialed)|(forwarded|diverted) to (a )?voice ?mail|record your message|leave an? (additional )?message|reply after the tone|person (you .{0,30})?is not available)/i;
/** Sound shorter than this that turns out to hold no words was a bump or a cough: say nothing about it. */
const SHORT_MS = 400;
export const MODEL_NOTE = /^\(?\s*(?:note\s*:|reply in\b)|\b(?:as requested|this (?:turn|reply|response) is in)\b/i;

/** The model sometimes misspells a place or programme name ("Tukkuguga"), and the voice then says it wrongly. */
export function fixNames(text: string, names: string[]): string {
  const known = names.flatMap((n) => n.split(/\s+/)).filter((n) => /^[A-Za-z]{7,}$/.test(n));
  return text.replace(/[A-Za-z]{7,}/g, (word) => {
    const w = word.toLowerCase();
    if (known.some((n) => n.toLowerCase() === w)) return word;
    // One letter wrong in a word of the same length.
    return known.find((n) => n.length === w.length && [...n.toLowerCase()].filter((c, i) => c !== w[i]).length === 1) ?? word;
  });
}
/** Consonants only, with sounds the recogniser mixes up taken as one (k/g, t/d, b/p, v/w), doubled letters as one. */
const skeleton = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "").replace(/[aeiouhy]/g, "")
  .replace(/[gcq]/g, "k").replace(/d/g, "t").replace(/b/g, "p").replace(/w/g, "v").replace(/(.)\1+/g, "$1");
/**
 * A place name heard in pieces or misspelt ("Monne kooda", "Tukku guda") is written as the option it sounds like, so the
 * AI takes it as the answer. Only long names (a short one like "Telugu" would catch "talk"), English letters, one or two
 * words, and only an exact sound match.
 */
export function spellChoices(text: string, options: string[]): string {
  const keys = options.map((o) => ({ o, k: skeleton(o) })).filter((x) => x.o.length >= 8 && x.k.length >= 3 && !/\s/.test(x.o));
  if (!keys.length || !/[a-z]/i.test(text)) return text;
  return text.replace(/\b([A-Za-z]+)(?:[ -]([A-Za-z]+))?\b/g, (m, a: string, b?: string) => {
    const both = keys.find((x) => b && x.k === skeleton(a + b));
    if (both) return both.o;
    const one = keys.find((x) => x.k === skeleton(a));
    if (one) return b ? `${one.o} ${b}` : one.o;
    return m;
  });
}
const QUESTION = /\?["')\]]*$/;
/** A bare greeting ("హలో, Ravi గారు?", "నమస్కారం అండి!", "Hello sir"): said once by the opening, never again. */
const GREETING = /^(?:హలో|హాయ్|నమస్కారం|నమస్తే|hello|hi|namaste|namaskaram|नमस्ते|नमस्कार|हेलो)(?=[\s,!.?]|$)/i;
/** Most a reply may say: one point and one question is a conversation, five sentences is a speech. */
export const MAX_SENTENCES = 3;
/** The model starting its reply with the opening line again, or with another greeting, on 11 Dec. */
export function repeatsGreeting(sentence: string, opening: string, first: boolean): boolean {
  const s = bare(sentence);
  if (s.length > 3 && bare(opening).includes(s)) return true;
  return first && GREETING.test(sentence.trim()) && sentence.trim().split(/\s+/).length <= 6;
}
const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "");

/** Splits streamed model text into whole sentences. Control tags are removed and reported, never spoken. */
export function takeSpeakable(buffer: string, final: boolean): { sentences: string[]; rest: string; ended: boolean; dnc: boolean } {
  let rest = buffer, ended = false, dnc = false;
  for (const m of rest.matchAll(TAG)) { ended = true; if (m[1]!.toUpperCase() === "DNC") dnc = true; }
  rest = rest.replace(TAG, " ");
  const sentences: string[] = [];
  for (;;) {
    const m = rest.match(SENTENCE_END);
    if (!m) break;
    const at = (m.index ?? 0) + m[1]!.length;
    const s = rest.slice(0, at).trim();
    rest = rest.slice(at).replace(/^\s+/, "");
    if (s) sentences.push(s);
  }
  if (!final && /\[[A-Z]{0,3}$/i.test(rest)) return { sentences: clean(sentences), rest, ended, dnc };
  if (final && rest.trim()) { sentences.push(rest.trim()); rest = ""; }
  return { sentences: clean(sentences), rest, ended, dnc };
}
const clean = (l: string[]) => l.map((s) => s.replace(/[*_#`[\]]/g, "").trim()).filter(Boolean);

/** The company that spoke most of a call. Calls can mix (female Telugu, a fallback sentence), so the label follows the majority. */
export function mostSpoken(u: Usage): "sarvam" | "plivo" | "eleven" | "cartesia" | "inworld" {
  const by = { sarvam: u.ttsChars + u.ttsMultiChars, plivo: u.ttsKoyalChars, eleven: u.ttsElevenChars, cartesia: u.ttsCartesiaChars, inworld: u.ttsInworldChars };
  // Ties go to the earlier company in this list, as before (Plivo over Sarvam).
  return (["plivo", "sarvam", "eleven", "cartesia", "inworld"] as const).reduce((best, k) => (by[k] > by[best] ? k : best), "plivo");
}

export interface Spoken { audio: Uint8Array; speaker: string }
/** The voice for this agent in this language. */
export function chooseSpeaker(ctx: CallContext, lang: string, override?: string): string {
  const chosen = override ?? ctx.agent.voiceId ?? "";
  // "sarvam-default" is our placeholder for "no particular voice", not a speaker name.
  const own = !chosen || chosen === SARVAM_DEFAULT_VOICE_ID ? undefined : chosen;
  // VOICE_TTS_SPEAKER_<LANG> overrides the automatic voice for a language, e.g. _HI.
  return ctx.agent.languageVoices?.[lang] || (!own && process.env[`VOICE_TTS_SPEAKER_${lang.toUpperCase()}`]) || voiceForLanguage(own, lang, ctx.agent.languages);
}
/** The voice for live speech, from whichever company it belongs to. Sarvam's older all-language voices use the real-time model. */
export function streamSpeaker(ctx: CallContext, lang: string, override?: string): string {
  const s = chooseSpeaker(ctx, lang, override);
  if (!s) return "";
  return s.startsWith(MULTI_PREFIX) ? flashVoiceFor(s, lang) : s;
}
/** One sentence in the agent's voice, as the bytes a call sends. */
export async function speakLine(providers: VoiceProviders, ctx: CallContext, text: string, lang: string, signal?: AbortSignal, override?: string): Promise<Spoken> {
  const speaker = chooseSpeaker(ctx, lang, override);
  const said = sayNames(englishNumbers(text, lang));
  const speak = (s: string) => providers.tts.synthesize(said, { language: voiceLangCode(lang, s, ctx.agent.languages), speaker: s, rate: RATE, tune: ctx.agent.voiceTuning }, signal);
  const pcm = await speak(speaker).catch((e: unknown) => {
    // A voice the model does not know must not silence the call: use the model's own default.
    if (!speaker || signal?.aborted || (e as { status?: number }).status !== 400) throw e;
    return speak("");
  });
  return { audio: pcmToBytes(pcm), speaker };
}

export interface EngineDeps {
  ctx: CallContext; providers: VoiceProviders; transport: CallTransport;
  speaker?: string; config?: Partial<EngineConfig>; rates?: RateCard; now?: () => number;
  /** The opening line, already being made since the phone was answered. */
  opening?: Promise<Spoken>;
  /** The AI speech detector: sound that is not a human voice is not taken as the person speaking. */
  speech?: SpeechModel;
  /** Krisp voice isolation: used when the business has it switched on. */
  krisp?: KrispVoiceIsolation;
  log?: (msg: string, extra?: unknown) => void;
}

interface ActiveTurn { ctl: AbortController }
/** One reply being spoken over a live connection. */
interface Live { texts: string[]; /** Sentences in another language than the stream's, said after it ends. */ after: string[]; failed: boolean; gotAudio: boolean; bytes: number; done: Promise<void>; say(text: string): void; finish(): void; close(): void }
interface Timing { quietSince: number; heardMs: number; /** Listening alone, including a second listen. */ sttMs?: number; /** From asking the model to its first words. */ llmMs?: number }

export class CallEngine {
  readonly transcript: Turn[] = [];
  readonly done: Promise<CallEnd>;
  private resolveDone!: (e: CallEnd) => void;
  private cfg: EngineConfig;
  private now: () => number;
  private player: Player;
  private vad: TurnDetector;
  private lastSorryAt = -Infinity;
  private usage: Usage = emptyUsage();
  private llm: TokenUsage[] = [];
  private turn: ActiveTurn | null = null;
  private lang: string; private opening: string; private system: string;
  /** The person asked for a language: only another request changes it. */
  private langChosen = false;
  private startedAtMs = 0;
  private ended = false; private wrapping = false; private started = false;
  /** While the opening line is being made and spoken, the caller cannot cut it off. */
  private greeting = false;
  /** Something said over the opening line, answered as soon as the line is finished. */
  private early: { pcm: Int16Array; speechMs: number } | null = null;
  /** The last sound that counted as speech stopped the agent in the middle of a sentence. */
  private cutOff = false;
  /** Live listening: the person's words are being sent while they speak. */
  private hearing: SttStreamSession | null = null;
  /** The last half second of the line, kept so a live listener also gets the start of the first word. */
  private recent: Int16Array[] = []; private recentSamples = 0;
  /** After two live listens in a row that gave nothing, the call goes back to the ordinary way for good. */
  private liveHearFailures = 0;
  /** Smart turns: the agent's voice is held (not dropped) while we find out whether the person said words or just "hmm". */
  private paused = false;
  /** What the agent is saying now, so an interrupted reply is remembered as far as it got. */
  private speaking: { turn: Turn; audio: LiveAudio } | null = null;
  private speechStarts = 0;
  private doNotContact = false; private voicemail = false; private silences = 0; private failures = 0; private userTurns = 0;
  private silenceTimer: ReturnType<typeof setTimeout> | null = null;
  private owesNotice = false;
  private maxTimer: ReturnType<typeof setTimeout> | null = null;
  private graceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private d: EngineDeps) {
    this.cfg = { ...DEFAULT_ENGINE_CONFIG, ...d.config };
    this.now = d.now ?? Date.now;
    // Someone talking in the room is quieter than the person speaking into the phone: under a quarter of their level is ignored.
    this.vad = new TurnDetector({ rate: RATE, minSpeechMs: this.cfg.minSpeechMs, endSilenceMs: this.cfg.endSilenceMs, nearFactor: this.cfg.nearVoice ?? 0.25, shadow: this.cfg.filters !== "on" });
    this.voiceAi = d.speech?.open();
    // Background voices and noise come off the caller's audio before anything here listens to it.
    if (d.krisp && d.ctx.agent.krisp) this.cleaner = d.krisp.open((pcm) => this.hearAudio(pcm));
    this.lang = d.ctx.agent.languages[0] ?? "en";
    this.opening = openingLine(d.ctx);
    this.owesNotice = noticePending(d.ctx, this.opening);
    this.system = buildSystemPrompt(d.ctx, this.opening, Math.max(1, Math.round(d.ctx.agent.maxDurationSec / 60)));
    this.player = new Player((f) => d.transport.sendFrame(f), this.now);
    this.done = new Promise((r) => (this.resolveDone = r));
  }

  private get agentBusy() { return this.turn !== null || this.player.playing; }
  private get smart() { return !!this.d.ctx.agent.voiceTuning?.smartTurns; }

  /** The agent was cut off: what she said is only what was heard, so the model does not carry on from words nobody heard. */
  private trimSpoken(): void {
    const s = this.speaking; this.speaking = null;
    if (!s) return;
    const a = s.audio, full = s.turn.text;
    const fraction = a.ended ? a.framesPlayed / Math.max(1, a.framesTotal) : Math.min(0.95, (a.framesPlayed * 0.02) / Math.max(1, full.length / CHARS_PER_SECOND));
    s.turn.text = cutSpoken(full, fraction);
  }
  /** Drops the agent's voice for good: remembers how far she got, empties the buffer here and on the phone line. */
  private silenceAgent(): void {
    this.trimSpoken(); this.paused = false;
    this.player.clear(); this.d.transport.clearAudio();
  }

  /** Call answered and the stream is open: speak the opening line first. */
  async start(): Promise<void> {
    if (this.started || this.ended) return;
    this.started = true;
    this.startedAtMs = this.now();
    this.maxTimer = setTimeout(() => void this.wrapUp("max_duration"), this.d.ctx.agent.maxDurationSec * 1000);
    const ctl = new AbortController();
    this.turn = { ctl };
    // People say "hello" as they pick up; that must not swallow the opening.
    this.greeting = true;
    // Let them say it first: an opening that plays over their "Hello" sounds like a recording, and they hang up.
    await this.waitForHello(ctl.signal);
    try {
      const ready = await this.d.opening?.catch(() => undefined);
      if (!ready) await this.speakFixed(this.opening, ctl.signal);
      else if (!ctl.signal.aborted) { this.count(ready.speaker, this.opening); this.enqueueSpoken(ready.audio, this.opening, {}); }
      await this.player.whenIdle();
    } catch (e) {
      if (!ctl.signal.aborted) { this.d.log?.("opening failed", e instanceof Error ? e.message : e); await this.end("error"); return; }
    } finally { this.greeting = false; if (this.turn?.ctl === ctl) this.turn = null; }
    // The opening is written in the first language; a contact with a stated preference gets it from here on.
    this.lang = preferredLanguage(this.d.ctx.agent.languages, this.d.ctx.vars.language) ?? this.lang;
    const early = this.early; this.early = null;
    if (early && !this.ended && !this.vad.speaking) { void this.onUtterance(early.pcm, early.speechMs, undefined, true); return; }
    await this.afterAgentAudio(ctl);
  }

  /** Waits until the person has said their "Hello", or a short while if they stay quiet. */
  private waitForHello(signal: AbortSignal): Promise<void> {
    const wait = this.cfg.helloWaitMs ?? 0;
    if (wait <= 0 || signal.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout>;
      // Their "Hello" is answered by the opening itself, not by a reply after it.
      // The hello was the person picking up the phone: that is how loud they speak.
      const done = () => { clearTimeout(timer); this.helloHeard = null; if (this.early) this.vad.learnVoice(this.lastLevel); this.early = null; signal.removeEventListener("abort", done); resolve(); };
      // Still talking when the time is up: give them a little longer to finish.
      const check = () => { if (this.vad.speaking && !extended) { extended = true; timer = setTimeout(done, 1500); } else done(); };
      let extended = false;
      timer = setTimeout(check, wait);
      this.helloHeard = done;
      signal.addEventListener("abort", done);
    });
  }
  private helloHeard: (() => void) | null = null;

  // --- incoming audio -----------------------------------------------------------------------------

  onAudio(pcm: Int16Array): void {
    if (this.ended || !this.started) return;
    if (this.cleaner) this.cleaner.push(pcm); else this.hearAudio(pcm);
  }

  private cleaner?: Cleaner;
  /** The caller's audio as the call hears it: cleaned by Krisp when that is on, otherwise as it came. */
  private hearAudio(pcm: Int16Array): void {
    if (this.ended || !this.started) return;
    this.vad.startMsOverride = this.agentBusy && !this.greeting ? this.cfg.bargeInMs : null;
    const live = this.liveListening;
    if (live) this.remember(pcm);
    if (this.voiceAi) { this.voiceAi.push(pcm); this.vad.voiceNow = this.voiceAi.voice; }
    for (const ev of this.vad.push(pcm)) {
      if (this.wrapping) continue;
      // The opening cannot be cut off, but what is said over it still counts.
      if (this.greeting) { if (ev.type === "speech_end") { this.early = ev; this.lastLevel = ev.level; this.helloHeard?.(); } continue; }
      if (ev.type === "speech_start") { this.startHearing(); this.onSpeechStart(); }
      else if (ev.type === "speech_end") { const h = this.hearing; this.hearing = null; this.lastLevel = ev.level; void this.onUtterance(ev.pcm, ev.speechMs, h ?? undefined); }
      else { this.stopHearing(); this.resumeIfPaused(); void this.onNoise(); }
    }
    // Every frame after the first goes up as it arrives (the first one went with the buffered start of the word).
    if (this.hearing && !this.justStarted) this.hearing.send(pcm);
    this.justStarted = false;
  }

  private justStarted = false;
  private voiceAi?: VoiceStream;
  /** How loud the last finished utterance was, to learn the person's voice from once its words are known. */
  private lastLevel = 0;
  private get liveListening() { return !!this.d.providers.sttStream && !!this.d.ctx.agent.voiceTuning?.streaming && this.liveHearFailures < 2; }
  private remember(pcm: Int16Array): void {
    this.recent.push(pcm); this.recentSamples += pcm.length;
    while (this.recentSamples > RATE * 0.6 && this.recent.length > 1) this.recentSamples -= this.recent.shift()!.length;
  }
  /** The person has started speaking: open the live listener and give it the start of the word, then everything that follows. */
  private startHearing(): void {
    if (!this.liveListening) return;
    this.stopHearing();
    const names = Object.entries(this.d.ctx.vars).filter(([k]) => /name/i.test(k)).map(([, v]) => v);
    const hints = [...new Set([this.d.ctx.businessName, ...names])].filter((h) => h && h.length < 64).slice(0, 20);
    const session = this.d.providers.sttStream!.open({ language: this.multilingual ? "auto" : langCode(this.lang), hints, rate: RATE }, {
      // While the agent's voice is held: real words from the person mean she should stop now, not when they finish.
      partial: (text) => { if (this.paused && this.hearing === session && !isBackchannel(text) && realWords(text) >= INTERRUPT_WORDS) this.confirmInterrupt(); },
    });
    this.hearing = session;
    for (const f of this.recent) session.send(f);
    this.justStarted = true;
  }
  private stopHearing(): void { this.hearing?.close(); this.hearing = null; }
  /** Real words were heard over the agent: stop her for good. */
  private confirmInterrupt(): void {
    this.d.log?.("real words over the agent; stopping her");
    this.paused = false; this.turn?.ctl.abort(); this.turn = null;
    this.silenceAgent();
  }

  private resumeIfPaused(): void { if (this.paused) { this.paused = false; this.player.resume(); } }

  private onSpeechStart(): void {
    this.clearSilence();
    this.cutOff = this.player.playing;
    this.speechStarts++;
    if (this.agentBusy) {
      // Smart turns: hold the voice and listen. A "hmm" lets her carry on; words stop her (decided in onUtterance).
      if (this.smart && this.player.playing && !this.wrapping) { this.paused = true; this.player.pause(); return; }
      // Barge-in: stop generating, stop playback, tell Plivo to drop what it buffered.
      this.turn?.ctl.abort(); this.turn = null;
      this.silenceAgent();
    }
  }

  /** She is saying the opening question or asking again: a short "Yes" now answers her. */
  private askingNow(): boolean {
    const said = this.transcript.filter((t) => t.role === "agent");
    const last = said[said.length - 1]?.text ?? "";
    return said.length <= 1 || Object.values(REPEAT).includes(last) || Object.values(STILL_THERE).includes(last);
  }

  /** The person said something that has had no answer yet (the reply being prepared was dropped). */
  private get unanswered() { return this.transcript[this.transcript.length - 1]?.role === "user"; }

  /**
   * The sound that started was too short to be speech (a cough, a bump, someone in the room). It has already stopped
   * whatever the agent was doing, so carry on; otherwise the line stays silent until the person speaks again.
   */
  private async onNoise(): Promise<void> {
    if (this.ended || this.turn || this.player.playing) return;
    if (!this.unanswered) { this.armSilence(this.cutOff ? this.cfg.afterNoiseMs : undefined); return; }
    this.d.log?.("noise dropped the reply; answering again");
    const ctl = new AbortController();
    this.turn = { ctl };
    try { await this.respond(ctl); } catch (e) { await this.turnFailed(ctl, e); }
  }

  private async turnFailed(ctl: AbortController, e: unknown): Promise<void> {
    if (ctl.signal.aborted) return;
    this.d.log?.("turn failed", e instanceof Error ? e.message : e);
    if (++this.failures >= 3) { await this.end("error"); return; }
    try { await this.speakFixed(pick(REPEAT, this.lang), ctl.signal); } catch { /* nothing more to do */ }
    if (this.turn?.ctl === ctl) this.turn = null;
    await this.afterAgentAudio(ctl);
  }

  private async onUtterance(pcm: Int16Array, speechMs: number, live?: SttStreamSession, overOpening = false): Promise<void> {
    const level = this.lastLevel;
    let heard: { text: string; language?: string } | undefined;
    let quietSince = this.now();
    if (this.paused) {
      // The agent's voice is held. Hear what was said before deciding whether she should stop.
      this.usage.sttSeconds += pcm.length / RATE;
      try { heard = await this.transcribe(pcm, AbortSignal.timeout(this.cfg.replyTimeoutMs * 2), live); } catch { heard = { text: "" }; }
      if (this.ended) return;
      if (!this.paused) return;
      // A "Yes" while she asks again ("Sorry, could you say that again?") or reads the opening question is the answer, not a
      // sound of listening (18 Dec: the "Yes" to "am I speaking with Santhosha?" was dropped and the call never got going).
      if (isBackchannel(heard.text) && !this.askingNow()) { this.d.log?.("a sound of listening; carrying on", heard.text); this.resumeIfPaused(); return; }
      this.turn?.ctl.abort(); this.turn = null;
      this.silenceAgent();
    }
    this.turn?.ctl.abort();
    const ctl = new AbortController();
    this.turn = { ctl };
    this.clearSilence();
    try {
      if (!heard) { this.usage.sttSeconds += pcm.length / RATE; quietSince = this.now(); }
      // Not tied to this turn: if the person carries on talking, these words must still be heard.
      const got = heard ?? await this.transcribe(pcm, AbortSignal.timeout(this.cfg.replyTimeoutMs * 2), live);
      // "Monne kooda" is Manneguda: the answer is written with the option's own name, so it is never asked for again.
      const text = spellChoices(got.text, this.d.ctx.agent.fields.filter((f) => f.type === "choice").flatMap((f) => f.options ?? [])), language = got.language;
      if (this.ended) return;
      const timing: Timing = { quietSince, heardMs: this.now() - quietSince, sttMs: this.now() - quietSince };
      if (ctl.signal.aborted) {
        if (!text) return;
        this.pushTurn("user", text); this.userTurns++;
        // Whatever interrupted has gone quiet without taking over, so answer these words now.
        if (this.turn || this.vad.speaking || this.player.playing) return;
        const next = new AbortController();
        this.turn = { ctl: next };
        this.clearSilence();
        await this.respond(next);
        return;
      }
      if (!text) {
        if (speechMs < SHORT_MS) { this.turn = null; await this.onNoise(); return; }
        await this.sayAgain(ctl); return;
      }
      // The "Hello" of someone picking up, said as the opening began, does not answer the opening's question: wait for the answer
      // (18 Dec: that "Hello" was taken as the reply to "am I speaking with Santhosha?", and the "Yes" after it was lost).
      if (overOpening && this.userTurns === 0 && isGoAhead(text)) {
        this.d.log?.("hello said over the opening; waiting for the answer", text);
        if (this.turn?.ctl === ctl) this.turn = null;
        await this.afterAgentAudio(ctl); return;
      }
      this.pushTurn("user", text); this.userTurns++;
      // Real words: this was the person, so this is how loud they speak.
      if (realWords(text) >= 1) this.vad.learnVoice(level);
      // A language the person asked for stays until they ask for another: an English answer ("They are second class")
      // after "speak Telugu" must not switch the call back to English.
      // A mixed reply keeps it, but a clear reply in another language (someone else takes the phone) moves the call.
      const asked = this.multilingual ? requestedLanguage(text) : undefined;
      if (asked && this.d.ctx.agent.languages.includes(asked)) { this.lang = asked; this.langChosen = true; }
      else if (this.multilingual) {
        const known = [this.d.ctx.businessName, ...this.d.ctx.agent.fields.flatMap((f) => f.options ?? []), ...Object.values(this.d.ctx.vars)];
        // Near the start, a one-word reply like "Boliye" or "Cheppandi" already says the language.
        const next = (!this.langChosen && this.userTurns <= 3 ? greetingLanguage(this.d.ctx.agent.languages, text) : undefined)
          ?? nextLanguage(this.d.ctx.agent.languages, text, language, known, [...this.transcript].reverse().find((x) => x.role === "agent")?.text);
        // Once the call is in Hindi or Telugu, a short English-looking reply ("And vaallu 4th class", "Aa okay andi") is the same
        // person mixing in English words, not a move to English: flipping back gave the Telugu replies the English voice.
        const settled = this.langChosen || this.lang !== (this.d.ctx.agent.languages[0] ?? "en");
        if (settled ? leavesChosen(next, this.lang, text, known) : next && next !== this.lang) { this.d.log?.("language changed", `${this.lang} -> ${next}`); this.lang = next!; }
      }
      if (this.userTurns <= 6 && VOICEMAIL.test(text)) { this.turn = null; await this.voicemailDetected(); return; }
      if (isOptOut(text)) { await this.optOut(ctl); return; }
      // Something that sounds unfinished ("my son is in..."): give the person a moment to carry on before answering.
      if (this.smart && looksUnfinished(text) && !(await this.hold(ctl))) return;
      await this.respond(ctl, timing);
    } catch (e) {
      await this.turnFailed(ctl, e);
    }
  }

  /**
   * A key pressed on the phone. 1 to 5 count as the person's answer, like a spoken number, so a rating still arrives when the
   * line is too noisy to hear it. Other keys are ignored.
   */
  async onKey(digit: string): Promise<void> {
    if (this.ended || !/^[1-5]$/.test(digit)) return;
    this.turn?.ctl.abort();
    this.stopHearing();
    this.silenceAgent();
    this.clearSilence();
    const ctl = new AbortController();
    this.turn = { ctl };
    try {
      this.pushTurn("user", digit); this.userTurns++;
      await this.respond(ctl);
    } catch (e) {
      await this.turnFailed(ctl, e);
    }
  }

  /** Nothing clear was heard: ask again without troubling the model, but not over and over. */
  private async sayAgain(ctl: AbortController): Promise<void> {
    // Unclear sound on top of an answer already heard: reply to that answer rather than ask for it again.
    if (this.unanswered) { await this.respond(ctl); return; }
    if (this.now() - this.lastSorryAt >= this.cfg.sorryGapMs) {
      this.lastSorryAt = this.now();
      await this.speakFixed(pick(REPEAT, this.lang), ctl.signal);
    }
    if (this.turn?.ctl === ctl) this.turn = null;
    await this.afterAgentAudio(ctl);
  }

  /** Waits a little; false if the person began again (or anything else took over) in the meantime. */
  private hold(ctl: AbortController): Promise<boolean> {
    return new Promise((resolve) => {
      const done = (ok: boolean) => { clearTimeout(timer); ctl.signal.removeEventListener("abort", onAbort); resolve(ok); };
      const onAbort = () => done(false);
      const timer = setTimeout(() => done(!ctl.signal.aborted && !this.ended), this.cfg.holdMs);
      ctl.signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  private get multilingual() { return this.d.ctx.agent.languages.length > 1; }

  private async transcribe(pcm: Int16Array, signal: AbortSignal, live?: SttStreamSession): Promise<{ text: string; language?: string }> {
    // Only names. Other sheet columns (branch, class) made an unclear "hello" come out as the person's branch.
    const names = Object.entries(this.d.ctx.vars).filter(([k]) => /name/i.test(k)).map(([, v]) => v);
    const hints = [...new Set([this.d.ctx.businessName, ...names])].filter((h) => h && h.length < 64).slice(0, 20);
    try {
      // With several languages the recogniser works out which one it is hearing.
      const hear = (language: string, words = hints) => this.d.providers.stt.transcribe(pcm, RATE, { language, hints: words }, signal);
      // Live listening: the words are usually ready the moment the person stops. Anything else falls back to the ordinary way.
      const early = live ? await live.finish(1500).catch(() => undefined) : undefined;
      // Only a listener that never answered counts against it; "nothing heard" is an answer.
      if (live) { if (early) this.liveHearFailures = 0; else this.liveHearFailures++; live.close(); }
      // With several languages the recogniser always works out the language itself, so a change of language is heard.
      let r = early?.text ? early : await hear(this.multilingual ? "unknown" : langCode(this.lang));
      // The person chose Hindi or Telugu and the recogniser wrote it in English letters ("Vinale madam, cheppandi"): listen again
      // in their language, so the AI gets it in its own letters, which it reads far better.
      const roman = r.text && this.langChosen && this.lang !== "en" && !/[^\u0000-\u024f\s]/.test(r.text) ? romanIndic(r.text) : undefined;
      if (roman?.lang === this.lang) {
        this.usage.sttSeconds += pcm.length / RATE;
        const again = await hear(langCode(this.lang));
        if (again.text.trim()) r = { ...again, language: again.language ?? langCode(this.lang) };
      }
      // On a noisy line the recogniser may "hear" a language this agent does not speak, and write nonsense. Listen again in ours.
      const detected = r.language?.slice(0, 2).toLowerCase();
      if (this.multilingual && detected && detected !== "en" && detected !== "un" && !this.d.ctx.agent.languages.includes(detected)) {
        this.usage.sttSeconds += pcm.length / RATE;
        r = await hear(langCode(this.lang));
      }
      // Nothing but one of our own words is the mark of a guess: listen once more without the list.
      if (hints.some((h) => bare(h) === bare(r.text))) {
        this.usage.sttSeconds += pcm.length / RATE;
        r = await hear(r.language ?? langCode(this.lang), []);
      }
      return { text: r.text.trim(), language: r.language };
    } catch (e) {
      if (signal.aborted) throw e;
      this.d.log?.("stt failed", e instanceof Error ? e.message : e);
      return { text: "" };
    }
  }

  // --- speaking -----------------------------------------------------------------------------------

  /** The language to speak one of the model's sentences in: the one it is written in (see scriptLanguage). */
  private sentenceLang(text: string): string {
    return this.multilingual ? scriptLanguage(text, this.d.ctx.agent.languages, this.lang) : this.lang;
  }
  private async synth(text: string, signal: AbortSignal): Promise<Uint8Array> {
    const r = await speakLine(this.d.providers, this.d.ctx, text, this.sentenceLang(text), signal, this.d.speaker);
    this.count(r.speaker, text);
    return r.audio;
  }
  private count(speaker: string, text: string): void {
    if (speaker.startsWith(KOYAL_PREFIX)) this.usage.ttsKoyalChars += text.length;
    else if (speaker.startsWith(ELEVEN_PREFIX)) this.usage.ttsElevenChars += text.length;
    else if (speaker.startsWith(CARTESIA_PREFIX)) this.usage.ttsCartesiaChars += text.length;
    else if (speaker.startsWith(INWORLD_PREFIX)) this.usage.ttsInworldChars += text.length;
    // "multi:" voices are spoken by bulbul:v4-flash now, at its price.
    else this.usage.ttsChars += text.length;
  }
  /** Records the sentence in the transcript at the moment its first frame is sent, so interrupted speech is not claimed. */
  private enqueueSpoken(audio: Uint8Array, text: string, spoken: { turn?: Turn; timing?: Timing }): void {
    this.player.enqueue(audio, () => {
      // How long the person waited after falling silent, to find what is slow.
      if (!spoken.turn && spoken.timing) this.d.log?.("reply timing ms", { silenceWait: this.cfg.endSilenceMs, hearing: spoken.timing.heardMs, lang: this.lang, llm: spoken.timing.llmMs, replying: this.now() - spoken.timing.quietSince - spoken.timing.heardMs });
      if (!spoken.turn) { spoken.turn = this.pushTurn("agent", text); } else spoken.turn.text += " " + text;
    });
  }
  private async speakFixed(text: string, signal: AbortSignal): Promise<void> {
    const audio = await this.synth(text, signal);
    if (signal.aborted) return;
    this.enqueueSpoken(audio, text, {});
  }

  private history(extra: string): ChatMessage[] {
    const msgs: ChatMessage[] = [];
    for (const t of this.transcript) {
      if (t.role === "system") continue;
      const role = t.role === "agent" ? "assistant" : "user";
      if (!msgs.length && role === "assistant") continue; // opening is already in the system prompt
      const last = msgs[msgs.length - 1];
      if (last && last.role === role) last.content += " " + t.text; else msgs.push({ role, content: t.text });
    }
    const last = msgs[msgs.length - 1];
    if (last && last.role === "user") last.content += `\n${extra}`; else msgs.push({ role: "user", content: extra });
    return msgs;
  }
  /**
   * Which language to reply in. Once the call has left the language the replies so far were in, a bare "(Reply in English.)"
   * was not enough: on 16 Dec the model wrote two more Telugu replies after the person spoke English, then slid back into
   * Telugu. So, while the call is in a language other than the one most replies so far were in, the note says so plainly.
   */
  private languageNote(): string {
    const name = LANG_NAME[this.lang] ?? "English";
    const earlier = this.transcript.filter((t) => t.role === "agent").map((t) => scriptLanguage(t.text, this.d.ctx.agent.languages, this.lang));
    const counts = earlier.reduce<Record<string, number>>((n, l) => ({ ...n, [l]: (n[l] ?? 0) + 1 }), {});
    const usual = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!usual || usual === this.lang) return `(Reply in ${name}.)`;
    const before = LANG_NAME[usual] ?? usual;
    return `(Reply in ${name}.) (The person now wants ${name}: reply only in ${name} from now on, even though your earlier replies were in ${before}. No ${before} words and no ${before} letters; names of places stay as they are.)`;
  }
  private clockNote(): string {
    const used = (this.now() - this.startedAtMs) / 1000, max = this.d.ctx.agent.maxDurationSec;
    return used >= max - 25 ? "(Clock: time is almost up. Ask nothing more: say a short goodbye and write [END].)" : `(Clock: ${Math.round(used)} of ${max} seconds used.)`;
  }

  /** One agent turn: stream the chat reply, speaking each sentence as soon as it is complete. */
  private async respond(ctl: AbortController, timing?: Timing, retried = false): Promise<void> {
    const slow = new AbortController(), signal = AbortSignal.any([ctl.signal, slow.signal]);
    const watchdog = setTimeout(() => slow.abort(), this.cfg.replyTimeoutMs);
    const spoken: { turn?: Turn; timing?: Timing } = { timing };
    const messages: ChatMessage[] = [{ role: "system", content: this.system }, ...this.history(this.multilingual ? `${this.clockNote()} ${this.languageNote()}` : this.clockNote())];
    let chain: Promise<void> = Promise.resolve(), buffer = "", endAfter = false, queued = 0, asked = false;
    this.speaking = null;
    // Live voice (when the agent has it on): the whole reply goes over one connection, so it is spoken in one tone.
    const live = this.startLive(signal, spoken, () => clearTimeout(watchdog));
    const names = [this.d.ctx.businessName, ...this.d.ctx.agent.fields.flatMap((f) => f.options ?? [])];
    const canned = new Set(["…", ...Object.values(REPEAT), ...Object.values(STILL_THERE)]);
    const replies = this.transcript.filter((t) => t.role === "agent" && !canned.has(t.text)).length - 1;
    // After a mere "Cheppandi" or "Hello" there is nothing to acknowledge: her reply starts straight in, never with "Sare andi".
    // Nor does her first reply after the opening: "Arthamaindi" to a "Hello?" makes no sense.
    let opener = replies <= 0 || isGoAhead([...this.transcript].reverse().find((t) => t.role === "user")?.text ?? "");
    let sentences = 0;
    // A question from the opening that the model asks again ("Am I speaking with Santhosha?" after a "Hello"): dropped as a repeat,
    // but said after all when the reply has nothing else, instead of "Sorry, could you say that again?" (18 Dec: that looped).
    let repeatedQuestion: string | undefined;
    /** Says one sentence; false when it was dropped (a note, a repeated greeting, past the limit), so it cannot end the turn. */
    const say = (raw: string): boolean => {
      // The model's notes to itself ("Note: this turn is in Telugu as requested.") are never said aloud (11 Dec call).
      if (MODEL_NOTE.test(raw.trim())) return false;
      // The opening already greeted them: a second "Hello, Ravi garu? Namaskaram" is dropped.
      if (repeatsGreeting(raw, this.opening, replies <= 0)) { if (QUESTION.test(raw.trim())) repeatedQuestion ??= raw.trim(); return false; }
      // A question always gets through; past a few sentences, the rest of a speech does not.
      if (sentences >= MAX_SENTENCES && !QUESTION.test(raw)) return false;
      sentences++;
      let text = spokenTelugu(fixNames(raw, names));
      if (opener) { opener = false; text = dropAcknowledgement(text); if (!text.trim()) return false; }
      queued++;
      if (live) { live.say(text); return true; }
      const audio = this.synth(text, signal); audio.catch(() => undefined);
      chain = chain.then(async () => { const a = await audio; if (!signal.aborted) { clearTimeout(watchdog); this.enqueueSpoken(a, text, spoken); } });
      // An interrupted turn may return before awaiting the chain; its failure must not go unhandled.
      chain.catch(() => undefined);
      return true;
    };
    const flush = (final: boolean) => {
      const r = takeSpeakable(buffer, final); buffer = r.rest;
      if (r.ended) endAfter = true;
      if (r.dnc) this.doNotContact = true;
      // A question ends the turn: whatever the model wrote after it (more facts, a second question) is not said, so the agent
      // asks one thing and waits for the answer, like a person (12 Dec: one reply ran intro, facts and a question together).
      for (const s of r.sentences) {
        if (asked) continue;
        if (say(s) && QUESTION.test(s)) asked = true;
      }
      if (!final) return;
      // Having asked something, hear the answer: drop the goodbye and stay on the line.
      if (asked && endAfter && !this.doNotContact) endAfter = false;
    };
    try {
      // The introduction should have said the call is recorded. If two replies went by without it, say it ourselves.
      // Count her real replies only: a "Sorry, could you say that again?" after a second "Hello" is not an introduction gone by.
      if (this.owesNotice && replies >= 2) {
        if (this.transcript.some((t) => t.role === "agent" && mentionsRecording(t.text))) this.owesNotice = false;
        else say(pick(RECORDED, this.lang));
      }
      const asked0 = this.now();
      for await (const delta of this.d.providers.chat.stream(messages, signal)) {
        if (signal.aborted) break;
        if (delta.usage) { this.llm.push(delta.usage); continue; }
        if (delta.text) { if (timing && timing.llmMs === undefined) timing.llmMs = this.now() - asked0; buffer += delta.text; flush(false); }
      }
      if (!signal.aborted) {
        flush(true); await chain;
        if (live) {
          live.finish(); await live.done;
          if (!signal.aborted && live.failed) await this.finishWithoutLive(live, signal, spoken, () => clearTimeout(watchdog));
          if (!signal.aborted && live.after.length) await this.speakAfterLive(live.after, signal, spoken, () => clearTimeout(watchdog));
        }
      }
    } catch (e) {
      if (!slow.signal.aborted) throw e;
    } finally { clearTimeout(watchdog); live?.close(); }
    if (ctl.signal.aborted) return;
    if (slow.signal.aborted) {
      this.d.log?.("reply too slow", { retried });
      if (retried) throw new Error("no reply in time, twice");
      return this.respond(ctl, timing, true);
    }
    this.failures = 0;
    if (!queued) await this.speakFixed(repeatedQuestion ? spokenTelugu(fixNames(repeatedQuestion, names)) : pick(REPEAT, this.lang), ctl.signal);
    if (this.turn?.ctl === ctl) this.turn = null;
    if (endAfter) { await this.player.whenIdle(); if (!ctl.signal.aborted) await this.end(this.doNotContact ? "opt_out" : "agent_end"); return; }
    await this.afterAgentAudio(ctl);
  }

  /** One reply over a live connection, or nothing if this agent (or this voice) does not use it. */
  private startLive(signal: AbortSignal, spoken: { turn?: Turn; timing?: Timing }, heardFirst: () => void): Live | undefined {
    const tts = this.d.providers.ttsStream;
    if (!tts || !this.d.ctx.agent.voiceTuning?.streaming) return undefined;
    let lang = this.lang, speaker = streamSpeaker(this.d.ctx, lang, this.d.speaker);
    if (!speaker) return undefined;
    const texts: string[] = [];
    const live = { texts, after: [], failed: false, gotAudio: false, bytes: 0 } as unknown as Live;
    let audio: LiveAudio | undefined;
    let settle!: () => void;
    live.done = new Promise<void>((r) => (settle = r));
    // The connection is opened in the call's language straight away (no wait), and opened again in another language if the
    // reply turns out to be written in one: the voice must be told the language of the words it is given (16 Dec, "Manne good").
    const open = (l: string, s: string): TtsStreamSession => {
      const me: TtsStreamSession = tts.open({ language: voiceLangCode(l, s, this.d.ctx.agent.languages), speaker: s, rate: RATE, tune: this.d.ctx.agent.voiceTuning }, {
        audio: (b) => {
          if (me !== session || signal.aborted || this.ended) return;
          live.gotAudio = true; live.bytes += b.length;
          audio ??= this.player.openLive(() => {
            heardFirst();
            if (spoken.turn) return;
            const timing = spoken.timing;
            if (timing) this.d.log?.("reply timing ms", { silenceWait: this.cfg.endSilenceMs, hearing: timing.heardMs, lang, llm: timing.llmMs, replying: this.now() - timing.quietSince - timing.heardMs, live: true });
            spoken.turn = this.pushTurn("agent", texts.join(" "));
            this.speaking = { turn: spoken.turn, audio: audio! };
          });
          audio.feed(b);
        },
        done: () => { if (me !== session) return; audio?.end(); settle(); },
        fail: (e) => { if (me !== session) return; live.failed = true; this.d.log?.("live voice failed; using the normal voice", e instanceof Error ? e.message : e); audio?.end(); settle(); },
      }, signal);
      return me;
    };
    let session = open(lang, speaker);
    signal.addEventListener("abort", () => { session.close(); settle(); }, { once: true });
    let started = false;
    const held: string[] = [];
    const push = (text: string) => {
      texts.push(text);
      this.count(speaker, text);
      if (spoken.turn) spoken.turn.text += " " + text;
      // One continuous stream: every sentence joins the same flow and the voice decides where to break, so the reply keeps one tone.
      session.push(sayNames(englishNumbers(text, lang)));
    };
    const begin = (l: string) => {
      if (l !== lang) {
        const s = streamSpeaker(this.d.ctx, l, this.d.speaker);
        if (s) { session.close(); lang = l; speaker = s; session = open(l, s); if (l !== this.lang) this.d.log?.("reply written in another language", `${this.lang} -> ${l}`); }
      }
      started = true;
      for (const h of held.splice(0)) push(h);
    };
    live.say = (text) => {
      if (live.after.length) { live.after.push(text); return; }
      const l = this.sentenceLang(text);
      if (!started) {
        // "Sure." or "Okay." before a Telugu or Hindi reply does not decide which language the reply is in.
        if (l === "en" && this.lang !== "en" && text.trim().split(/\s+/).length <= 3) { held.push(text); return; }
        begin(l); push(text); return;
      }
      // A sentence in another language waits until this stream ends, and is then spoken in its own language.
      if (l !== lang) { live.after.push(text); return; }
      push(text);
    };
    live.finish = () => { if (!started) begin(held.length ? this.sentenceLang(held.join(" ")) : lang); session.finish(); };
    live.close = () => session.close();
    return live;
  }

  /** Sentences of a live reply written in another language than its stream: each said the ordinary way, in its own language. */
  private async speakAfterLive(rest: string[], signal: AbortSignal, spoken: { turn?: Turn; timing?: Timing }, heardFirst: () => void): Promise<void> {
    const audio = await Promise.all(rest.map((t) => this.synth(t, signal)));
    if (signal.aborted) return;
    if (spoken.turn) spoken.turn.text += " " + rest.join(" ");
    audio.forEach((a, i) => this.player.enqueue(a, i === 0 ? () => { heardFirst(); if (!spoken.turn) spoken.turn = this.pushTurn("agent", rest.join(" ")); } : undefined));
  }

  /** The live connection broke: say whatever it had not yet spoken the ordinary way, so the call never goes quiet. */
  private async finishWithoutLive(live: Live, signal: AbortSignal, spoken: { turn?: Turn; timing?: Timing }, heardFirst: () => void): Promise<void> {
    // 16 kHz, 16-bit: 32 bytes a millisecond. Start again from the sentence that was being spoken when it broke.
    const heardChars = live.gotAudio ? (live.bytes / 32 / 1000) * CHARS_PER_SECOND : 0;
    let at = 0; const rest: string[] = [];
    for (const t of live.texts) { at += t.length + 1; if (at > heardChars) rest.push(t); }
    const audio = await Promise.all(rest.map((t) => this.synth(t, signal)));
    if (signal.aborted) return;
    audio.forEach((a, i) => this.player.enqueue(a, i === 0 ? () => { heardFirst(); if (!spoken.turn) spoken.turn = this.pushTurn("agent", live.texts.join(" ")); } : undefined));
  }

  private async optOut(ctl: AbortController): Promise<void> {
    this.doNotContact = true;
    await this.speakFixed(pick(OPT_OUT_CONFIRM, this.lang), ctl.signal);
    if (this.turn?.ctl === ctl) this.turn = null;
    await this.player.whenIdle();
    await this.end("opt_out");
  }

  /** Once the agent's audio has been sent, wait for the caller; arm the silence timer. */
  private async afterAgentAudio(ctl: AbortController): Promise<void> {
    const heard = this.speechStarts;
    await this.player.whenIdle();
    // Playback that stopped because the person started talking must not start the "are you there?" clock over their words.
    if (!this.ended && !ctl.signal.aborted && !this.turn && heard === this.speechStarts) this.armSilence();
  }

  // --- timers -------------------------------------------------------------------------------------

  private clearSilence() { if (this.silenceTimer) { clearTimeout(this.silenceTimer); this.silenceTimer = null; } }
  private armSilence(afterMs = this.cfg.silenceTimeoutSec * 1000) {
    this.clearSilence();
    if (this.ended || this.wrapping) return;
    this.silenceTimer = setTimeout(() => void this.onSilence(), afterMs);
  }
  private async onSilence(): Promise<void> {
    this.silenceTimer = null;
    if (this.ended || this.agentBusy) return;
    if (++this.silences > this.cfg.maxSilences) { await this.wrapUp("silence"); return; }
    const ctl = new AbortController(); this.turn = { ctl };
    try { await this.speakFixed(pick(STILL_THERE, this.lang), ctl.signal); } catch { /* ignore */ }
    if (this.turn?.ctl === ctl) this.turn = null;
    await this.afterAgentAudio(ctl);
  }

  /** Politely close (fixed line), then end. A grace timer guarantees the call ends even if speech fails. */
  private async wrapUp(reason: EndReason): Promise<void> {
    if (this.ended || this.wrapping) return;
    this.wrapping = true;
    this.clearSilence();
    this.turn?.ctl.abort(); this.turn = null;
    this.silenceAgent();
    this.graceTimer = setTimeout(() => void this.end(reason), this.cfg.wrapUpGraceMs);
    try {
      const ctl = new AbortController();
      await this.speakFixed(pick(CLOSING, this.lang), ctl.signal);
      await this.player.whenIdle();
    } catch { /* fall through to end */ }
    await this.end(reason);
  }

  // --- voicemail / ending -------------------------------------------------------------------------

  /** Hook for Plivo machine-detection events (and the transcript heuristic). Applies the agent's voicemail policy. */
  async voicemailDetected(): Promise<void> {
    if (this.ended || this.voicemail) return;
    this.voicemail = true; this.clearSilence();
    this.turn?.ctl.abort(); this.turn = null; this.silenceAgent();
    if (this.d.ctx.agent.voicemail === "leave_message") {
      try { await this.speakFixed(voicemailMessage(this.d.ctx), new AbortController().signal); await this.player.whenIdle(); } catch { /* hang up anyway */ }
    }
    await this.end("voicemail");
  }

  private pushTurn(role: Turn["role"], text: string): Turn {
    const t: Turn = { role, text, at: new Date(this.now()).toISOString() };
    this.transcript.push(t); return t;
  }

  /** Idempotent. `remote_hangup` means the far end already hung up. */
  async end(reason: EndReason): Promise<CallEnd> {
    if (this.ended) return this.done;
    this.ended = true;
    // One line per call on how the line sounded and what the filters did (or would have done), to find calls where a person went unheard.
    this.d.log?.("call audio", JSON.stringify({ conversation: this.d.ctx.conversationId, reason, filters: this.cfg.filters ?? "shadow", userTurns: this.userTurns,
      noiseFloor: Math.round(this.vad.noise), voiceLevel: this.vad.voice === null ? null : Math.round(this.vad.voice), ai: !!this.voiceAi, ...this.vad.stats }));
    for (const t of [this.silenceTimer, this.maxTimer, this.graceTimer]) if (t) clearTimeout(t);
    this.turn?.ctl.abort(); this.turn = null; this.trimSpoken(); this.stopHearing(); this.player.clear(); this.cleaner?.close();
    if (reason !== "remote_hangup") this.d.transport.hangup();
    const endedAtMs = this.now(), startedAtMs = this.startedAtMs || endedAtMs;
    this.usage.streamSeconds = (endedAtMs - startedAtMs) / 1000;
    let ext: Awaited<ReturnType<typeof extractFromTranscript>> | undefined;
    if (this.userTurns > 0 && !this.voicemail) {
      try { ext = await extractFromTranscript(this.d.providers.notes ?? this.d.providers.chat, this.d.ctx.agent, this.transcript, AbortSignal.timeout(60_000)); } catch { /* extraction is best effort */ }
    }
    const tokens = [...this.llm, ...(ext?.usage ?? [])];
    this.usage.llmInputTokens = tokens.reduce((n, t) => n + t.input, 0);
    this.usage.llmOutputTokens = tokens.reduce((n, t) => n + t.output, 0);
    this.usage.llmCachedTokens = tokens.reduce((n, t) => n + (t.cached ?? 0), 0);
    this.usage.llmEstimated = tokens.some((t) => t.estimated);
    const card = this.d.rates ?? rateCard(this.d.providers.chat.model.startsWith("gemini") ? "gemini" : "sarvam");
    const cost = costOf(this.usage, card);
    // The notes may be read by a different AI (Gemini) from the one that talked: price each at its own rate.
    const notesModel = (this.d.providers.notes ?? this.d.providers.chat).model;
    if (ext?.usage.length && !this.d.rates) {
      const notesRupees = llmRupees(ext.usage, rateCard(!notesModel.startsWith("gemini") ? "sarvam" : notesModel.includes("flash-lite") ? "gemini" : "gemini-notes"));
      const llm = llmRupees(this.llm, card) + notesRupees;
      cost.total += llm - cost.llm; cost.llm = llm;
      this.d.log?.("call notes cost", JSON.stringify({ conversation: this.d.ctx.conversationId, model: notesModel,
        input: ext.usage.reduce((n, t) => n + t.input, 0), output: ext.usage.reduce((n, t) => n + t.output, 0), paise: Math.round(notesRupees * 10000) / 100 }));
    }
    // Krisp bills per hour of audio streamed: $0.18 on Starter (KRISP_INR_PER_HOUR to change), in rupees.
    const krispRupees = this.cleaner ? (this.cleaner.seconds / 3600) * (Number(process.env.KRISP_INR_PER_HOUR) || 0.18 * 95) : 0;
    const status: ConversationResult["status"] = this.voicemail ? "voicemail" : reason === "error" && this.userTurns === 0 ? "failed" : "completed";
    // The person spoke but the notes could not be written: say so. Otherwise the call looks like a hang-up and the feedback is lost without a trace.
    const notesFailed = this.userTurns > 0 && !this.voicemail && !this.doNotContact && !ext?.ok;
    const outcome = this.doNotContact ? "opted_out" : this.voicemail ? "voicemail" : notesFailed ? UNCLEAR : ext?.outcome;
    const result: ConversationResult = {
      providerRef: this.d.ctx.conversationId, status, turns: this.transcript, extracted: { ...(ext?.extracted ?? {}), ...(notesFailed ? { _notes_failed: true } : {}) },
      ...(outcome ? { outcome } : {}), ...(ext?.said && outcome === ext.outcome ? { said: ext.said } : {}), ...(ext?.sentiment !== undefined ? { sentiment: ext.sentiment } : {}),
      ...(ext?.summary ? { summary: ext.summary } : notesFailed ? { summary: "The notes for this call could not be written. Please listen to the call." } : {}),
      usage: { unit: "minute", rawSeconds: Math.round(this.usage.streamSeconds), connected: true, providerCostPaise: Math.round((cost.total + krispRupees) * 100),
        // Rupees to paise. Female Telugu and "automatic" calls can mix suppliers, so the voices label follows what spoke most.
        costParts: { stt: Math.round(cost.stt * 100), sarvamVoice: Math.round((cost.tts - cost.ttsPlivo - cost.ttsEleven - cost.ttsCartesia - cost.ttsInworld) * 100), plivoVoice: Math.round(cost.ttsPlivo * 100),
          ...(this.usage.ttsElevenChars ? { elevenVoice: Math.round(cost.ttsEleven * 100) } : {}),
          ...(this.usage.ttsCartesiaChars ? { cartesiaVoice: Math.round(cost.ttsCartesia * 100) } : {}),
          ...(this.usage.ttsInworldChars ? { inworldVoice: Math.round(cost.ttsInworld * 100) } : {}),
          // Characters each company spoke, so a cost can be checked against that company's own usage page.
          chars: { sarvam: this.usage.ttsChars + this.usage.ttsMultiChars, plivo: this.usage.ttsKoyalChars, eleven: this.usage.ttsElevenChars, cartesia: this.usage.ttsCartesiaChars, inworld: this.usage.ttsInworldChars },
          ...(krispRupees ? { krisp: Math.round(krispRupees * 100) } : {}),
          ai: Math.round(cost.llm * 100), phone: Math.round(cost.phone * 100),
          voices: mostSpoken(this.usage) } },
      startedAt: new Date(startedAtMs).toISOString(), endedAt: new Date(endedAtMs).toISOString(),
    };
    const end: CallEnd = { result, doNotContact: this.doNotContact, reason };
    this.resolveDone(end);
    return end;
  }
}
