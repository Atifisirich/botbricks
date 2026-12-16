/**
 * Inworld (Premium 3) as the agent's voice, on TTS-2 Flash (or TTS-2) over its live connection.
 * Docs read on 2026-12-16: docs.inworld.ai/api-reference/ttsAPI/texttospeech/synthesize-speech-websocket, docs.inworld.ai/tts/tts-models.
 *
 * Each reply is one "context": created with the voice, model and language, each sentence sent and flushed as it is
 * written, then closed. Audio comes back as bare 16-bit samples ("PCM"). Every failure is reported, so the call speaks
 * with Sarvam instead. The key is the Base64 credential from Inworld's portal, sent as it is.
 */
import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import type { Pcm, TtsProvider, TtsStreamHandlers, TtsStreamProvider, TtsStreamSession, VoiceTuning } from "@botbricks/voice-engine";
import { evenBytes, lineOverStream } from "./stream-line";

const WSS = "wss://api.inworld.ai/tts/v1/voice:streamBidirectional";
export const INWORLD_MODEL = "inworld-tts-2-flash";
const RATES = [8000, 16000, 22050, 24000, 32000, 44100, 48000];

export interface InworldConfig {
  apiKey: string; model?: string; timeoutMs?: number;
  log?: (msg: string, extra?: unknown) => void;
  /** Test hook. */
  socketImpl?: typeof WebSocket; connectTimeoutMs?: number;
}

/** A WAV header at the start of a piece, which Inworld adds for some formats. Bare samples never start with "RIFF". */
const stripWav = (b: Uint8Array) => (b.length >= 44 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 ? b.subarray(44) : b);

export class InworldTts implements TtsProvider {
  constructor(private readonly cfg: InworldConfig) {}
  synthesize(text: string, opts: { language: string; speaker: string; rate: number; tune?: VoiceTuning }, signal?: AbortSignal): Promise<Pcm> {
    return lineOverStream(new InworldTtsStream(this.cfg), "inworld", text, opts, RATES, this.cfg.timeoutMs ?? 8000, signal, this.cfg.log);
  }
}

export class InworldTtsStream implements TtsStreamProvider {
  constructor(private readonly cfg: InworldConfig) {}

  open(opts: { language: string; speaker: string; rate: number; tune?: VoiceTuning }, h: TtsStreamHandlers, signal?: AbortSignal): TtsStreamSession {
    const cfg = this.cfg, Socket = cfg.socketImpl ?? WebSocket;
    const rate = RATES.includes(opts.rate) ? opts.rate : 16000;
    const ws = new Socket(WSS, { headers: { Authorization: `Basic ${cfg.apiKey}` } });
    const contextId = randomUUID();
    const pace = opts.tune?.pace ? Math.min(1.5, Math.max(0.5, opts.tune.pace)) : undefined;

    let opened = false, over = false, finishing = false, gotAudio = false, texts = 0;
    const t0 = Date.now();
    // The context is created first, before any text.
    const waiting: object[] = [{
      create: { voiceId: opts.speaker, modelId: cfg.model ?? INWORLD_MODEL, language: opts.language,
        audioConfig: { audioEncoding: "PCM", sampleRateHertz: rate, ...(pace ? { speakingRate: pace } : {}) } },
      contextId,
    }];
    const even = evenBytes();
    let quiet: ReturnType<typeof setTimeout> | null = null;

    const shut = () => { if (quiet) clearTimeout(quiet); clearTimeout(connectTimer); try { ws.close(); } catch { /* already closed */ } };
    const finish = (error?: unknown) => { if (over) return; over = true; shut(); if (error !== undefined) h.fail(error); else h.done(); };
    const send = (m: object) => { if (!over && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
    const post = (m: object) => { if (over) return; if (opened) send(m); else waiting.push(m); };

    const connectTimer = setTimeout(() => { if (!opened) finish(new Error("Inworld live voice did not connect in time")); }, cfg.connectTimeoutMs ?? 2500);
    ws.on("open", () => { opened = true; clearTimeout(connectTimer); for (const m of waiting.splice(0)) send(m); });
    ws.on("message", (raw) => {
      if (over) return;
      type Status = { code?: number; message?: string };
      let m: { result?: { audioChunk?: { audioContent?: string }; contextClosed?: unknown; status?: Status }; error?: Status };
      try { m = JSON.parse(String(raw)); } catch { return; }
      const bad = m.error ?? (m.result?.status?.code ? m.result.status : undefined);
      if (bad) {
        cfg.log?.("inworld refused", bad);
        // gRPC 3 (invalid argument) and 5 (not found) are a wrong voice or setting, like an HTTP 400.
        finish(Object.assign(new Error(`Inworld refused: ${bad.code ?? ""} ${bad.message ?? ""}`.trim()), { status: bad.code === 3 || bad.code === 5 ? 400 : undefined })); return;
      }
      const audio = m.result?.audioChunk?.audioContent;
      if (audio) {
        const bytes = even(stripWav(Buffer.from(audio, "base64")));
        if (bytes.length) {
          if (!gotAudio) cfg.log?.("inworld first audio ms", Date.now() - t0);
          gotAudio = true; h.audio(bytes);
        }
        if (finishing) { if (quiet) clearTimeout(quiet); quiet = setTimeout(() => finish(), 4000); }
      }
      if (m.result?.contextClosed) finish();
    });
    const lost = (why: string) => { if (!over) { if (finishing && gotAudio) finish(); else finish(new Error(why)); } };
    ws.on("error", (e) => lost(`Inworld live voice error: ${e instanceof Error ? e.message : String(e)}`));
    ws.on("close", (code) => lost(`Inworld live voice closed (${code})`));
    const stopNow = () => { if (over) return; send({ cancel_context: {}, contextId }); over = true; shut(); };
    if (signal?.aborted) stopNow(); else signal?.addEventListener("abort", stopNow, { once: true });

    return {
      push(text) {
        const body = text.trim();
        if (!body || finishing) return;
        // Each sentence is spoken as soon as it arrives.
        post({ send_text: { text: `${body} `, flush_context: {} }, contextId });
        texts++;
      },
      flush() { post({ flush_context: {}, contextId }); },
      finish() {
        if (finishing || over) return;
        finishing = true;
        if (!texts) { finish(); return; }
        post({ close_context: {}, contextId });
        quiet = setTimeout(() => { if (gotAudio) finish(); else finish(new Error("Inworld gave no audio")); }, 8000);
      },
      close: stopNow,
    };
  }
}
