/**
 * Sarvam's live voice (bulbul:v4-flash over a WebSocket): one connection per reply. Text goes in as the AI writes it and
 * audio comes back in pieces, so the whole reply is spoken in one connected tone instead of one request per sentence.
 * Protocol read on 2026-12-09: docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/streaming-api/web-socket
 *
 * Nothing here is allowed to leave a call silent: any failure is reported to `fail`, and the call falls back to the
 * sentence-by-sentence voice.
 */
import WebSocket from "ws";
import { pcmToBytes, resample, unwrapWav, type TtsStreamHandlers, type TtsStreamProvider, type TtsStreamSession, type VoiceTuning } from "@botbricks/voice-engine";

const URL_BASE = "wss://api.sarvam.ai/text-to-speech/ws";
/** After the last text has been sent, this long without any new audio counts as the end of the reply. */
const QUIET_MS = 350;
/** The server may never answer at all; give up on the end of a reply after this long. */
const NO_END_MS = 6000;

export interface StreamConfig {
  apiKey: string; model?: string; pace?: number; temperature?: number;
  /** Test hook: replaces the WebSocket class. */
  socketImpl?: typeof WebSocket; connectTimeoutMs?: number;
}

export class SarvamTtsStream implements TtsStreamProvider {
  constructor(private readonly cfg: StreamConfig) {}

  open(opts: { language: string; speaker: string; rate: number; tune?: VoiceTuning }, h: TtsStreamHandlers, signal?: AbortSignal): TtsStreamSession {
    const cfg = this.cfg, rate = opts.rate, t = opts.tune ?? {};
    const Socket = cfg.socketImpl ?? WebSocket;
    const url = `${URL_BASE}?model=${encodeURIComponent(cfg.model ?? "bulbul:v4-flash")}&send_completion_event=true`;
    const ws = new Socket(url, { headers: { "Api-Subscription-Key": cfg.apiKey } });

    let opened = false, closed = false, finishing = false, over = false;
    let pending = false, flushes = 0, finals = 0, texts = 0;
    /** Messages made before the connection opened; sent right after the voice is chosen. */
    const waiting: object[] = [];
    let quiet: ReturnType<typeof setTimeout> | null = null, noEnd: ReturnType<typeof setTimeout> | null = null;
    // A byte left over when a piece of audio ends in the middle of a sample.
    let odd: Uint8Array | null = null;
    let gotAudio = false;

    const stop = () => { if (quiet) clearTimeout(quiet); if (noEnd) clearTimeout(noEnd); quiet = noEnd = null; };
    const shut = () => { closed = true; stop(); try { ws.close(); } catch { /* already closed */ } };
    const finish = (error?: unknown) => {
      if (over) return; over = true; shut();
      if (error !== undefined) h.fail(error); else h.done();
    };
    const send = (msg: unknown) => { if (!closed && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)); };
    const post = (m: object) => { if (over) return; if (opened) send(m); else waiting.push(m); };
    const armEnd = () => {
      if (!finishing || over) return;
      if (quiet) clearTimeout(quiet);
      // Once every flush has been answered, a short quiet means the reply is complete.
      if (finals >= flushes) quiet = setTimeout(() => finish(), QUIET_MS);
    };

    const connectTimer = setTimeout(() => { if (!opened) finish(new Error("live voice did not connect in time")); }, cfg.connectTimeoutMs ?? 4000);

    ws.on("open", () => {
      opened = true; clearTimeout(connectTimer);
      send({ type: "config", data: {
        language_code: opts.language, speaker: opts.speaker,
        output_audio_codec: "linear16", speech_sample_rate: rate === 8000 || rate === 16000 || rate === 22050 || rate === 24000 ? rate : 16000,
        min_buffer_size: 30,
        ...((t.pace ?? cfg.pace) ? { pace: t.pace ?? cfg.pace } : {}),
        ...((t.expressiveness ?? cfg.temperature) ? { temperature: t.expressiveness ?? cfg.temperature } : {}),
        ...(t.pitch ? { pitch: t.pitch } : {}),
        ...(t.volume ? { loudness: t.volume } : {}),
      } });
      for (const m of waiting.splice(0)) send(m);
    });

    ws.on("message", (raw) => {
      if (over) return;
      let m: { type?: string; data?: { audio?: string; event_type?: string; message?: string; code?: number } };
      try { m = JSON.parse(String(raw)); } catch { return; }
      if (m.type === "error") { finish(new Error(`live voice refused: ${m.data?.code ?? ""} ${m.data?.message ?? ""}`.trim())); return; }
      if (m.type === "audio" && m.data?.audio) {
        const pcm = toPcmBytes(Buffer.from(m.data.audio, "base64"), rate, odd);
        odd = pcm.odd;
        if (pcm.bytes.length) { gotAudio = true; h.audio(pcm.bytes); }
        armEnd();
      } else if (m.type === "event" && m.data?.event_type === "final") {
        finals++;
        armEnd();
      }
    });

    const lost = (why: string) => {
      if (over) return;
      // The server closing after the whole reply was spoken is normal; closing before that is a failure.
      if (finishing && gotAudio && finals >= flushes) finish(); else finish(new Error(why));
    };
    ws.on("error", (e) => lost(`live voice error: ${e instanceof Error ? e.message : String(e)}`));
    ws.on("close", (code) => lost(`live voice closed (${code})`));

    const onAbort = () => { if (!over) { over = true; shut(); } };
    if (signal?.aborted) onAbort(); else signal?.addEventListener("abort", onAbort, { once: true });


    return {
      push(text) {
        const body = text.trim().slice(0, 2400);
        if (!body || finishing) return;
        post({ type: "text", data: { text: body } });
        pending = true; texts++;
      },
      flush() {
        if (!pending || finishing) return;
        post({ type: "flush" }); pending = false; flushes++;
      },
      finish() {
        if (finishing || over) return;
        if (pending) { post({ type: "flush" }); pending = false; flushes++; }
        finishing = true;
        if (!texts) { finish(); return; }
        noEnd = setTimeout(() => { if (gotAudio) finish(); else finish(new Error("live voice gave no end")); }, NO_END_MS);
        armEnd();
      },
      close() { if (!over) { over = true; shut(); } },
    };
  }
}

/** One message of audio as 16-bit samples at `rate`, whether Sarvam sends it bare or inside a WAV file. */
export function toPcmBytes(chunk: Uint8Array, rate: number, carried: Uint8Array | null): { bytes: Uint8Array; odd: Uint8Array | null } {
  if (chunk.length >= 12 && chunk[0] === 0x52 && chunk[1] === 0x49 && chunk[2] === 0x46 && chunk[3] === 0x46) {
    const { pcm, rate: got } = unwrapWav(Buffer.from(chunk));
    const out = got && got !== rate ? resample(pcm, got, rate) : pcm;
    return { bytes: new Uint8Array(pcmToBytes(out)), odd: carried };
  }
  let all = chunk;
  if (carried?.length) { all = new Uint8Array(carried.length + chunk.length); all.set(carried); all.set(chunk, carried.length); }
  const whole = all.length - (all.length % 2);
  return { bytes: all.slice(0, whole), odd: whole < all.length ? all.slice(whole) : null };
}
