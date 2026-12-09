/**
 * ElevenLabs as the agent's voice, on Eleven v4 Turbo (their real-time model, $0.04 per 1,000 characters).
 * v4 Turbo is served by the Text to Dialogue API's live connection, used here for every line.
 * Docs read on 2026-12-09:
 *   elevenlabs.io/docs/api-reference/text-to-dialogue/convert
 *   elevenlabs.io/docs/api-reference/text-to-dialogue/ttd-websocket
 *
 * Every failure is thrown (single request) or reported to `fail` (live), so the caller can speak with Sarvam instead.
 */
import WebSocket from "ws";
import { resample, type Pcm, type TtsProvider, type TtsStreamHandlers, type TtsStreamProvider, type TtsStreamSession, type VoiceTuning } from "@botbricks/voice-engine";

const WSS = "wss://api.elevenlabs.io";
export const ELEVEN_MODEL = "eleven_v4_turbo";
/** Rates ElevenLabs can send as bare 16-bit samples. */
const PCM_RATES = [8000, 16000, 22050, 24000];

export interface ElevenConfig {
  apiKey: string; model?: string; timeoutMs?: number;
  log?: (msg: string, extra?: unknown) => void;
  /** Test hook. */
  socketImpl?: typeof WebSocket; connectTimeoutMs?: number;
}

/** Samples from little-endian bytes. An odd last byte is dropped. */
function toPcm(bytes: Uint8Array): Pcm {
  const n = Math.floor(bytes.length / 2), out = new Int16Array(n);
  const view = new DataView(bytes.buffer, bytes.byteOffset, n * 2);
  for (let i = 0; i < n; i++) out[i] = view.getInt16(i * 2, true);
  return out;
}

/** Stability: ElevenLabs' one voice setting for v4. Our "expressiveness" is its opposite. */
const stabilityFor = (t?: VoiceTuning) => (t?.expressiveness ? Math.min(1, Math.max(0, 1 - t.expressiveness)) : undefined);

/**
 * One line (the opening, "sorry, could you repeat that", a sample in the editor). v4 Turbo is built to be used over its
 * live connection: a one-off request took 12 to 15 seconds in testing, so even single lines go over the connection and
 * the pieces are put together.
 */
export class ElevenLabsTts implements TtsProvider {
  constructor(private readonly cfg: ElevenConfig) {}

  async synthesize(text: string, opts: { language: string; speaker: string; rate: number; tune?: VoiceTuning }, signal?: AbortSignal): Promise<Pcm> {
    const asked = PCM_RATES.includes(opts.rate) ? opts.rate : 16000;
    const t0 = Date.now();
    let first = 0;
    const chunks: Uint8Array[] = [];
    await new Promise<void>((resolve, reject) => {
      const stop = (e?: unknown) => { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); if (e) reject(e); else resolve(); };
      const timer = setTimeout(() => { session.close(); stop(new Error(`ElevenLabs gave no complete line in ${this.cfg.timeoutMs ?? 8000} ms`)); }, this.cfg.timeoutMs ?? 8000);
      const onAbort = () => { session.close(); stop(signal?.reason ?? new Error("aborted")); };
      const session = new ElevenLabsTtsStream(this.cfg).open({ ...opts, rate: asked }, {
        audio: (b) => { if (!first) first = Date.now() - t0; chunks.push(b); },
        done: () => stop(),
        fail: (e) => stop(e),
      }, signal);
      if (signal?.aborted) { onAbort(); return; }
      signal?.addEventListener("abort", onAbort, { once: true });
      session.push(text.slice(0, 2000));
      session.finish();
    });
    this.cfg.log?.("elevenlabs line ms", { firstAudio: first, total: Date.now() - t0, chars: text.length });
    const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0; for (const c of chunks) { all.set(c, at); at += c.length; }
    const pcm = toPcm(all);
    if (!pcm.length) throw new Error("ElevenLabs returned no audio");
    return asked === opts.rate ? pcm : resample(pcm, asked, opts.rate);
  }
}

export class ElevenLabsTtsStream implements TtsStreamProvider {
  constructor(private readonly cfg: ElevenConfig) {}

  open(opts: { language: string; speaker: string; rate: number; tune?: VoiceTuning }, h: TtsStreamHandlers, signal?: AbortSignal): TtsStreamSession {
    const cfg = this.cfg, Socket = cfg.socketImpl ?? WebSocket;
    const rate = PCM_RATES.includes(opts.rate) ? opts.rate : 16000;
    const q = new URLSearchParams({ model_id: cfg.model ?? ELEVEN_MODEL, output_format: `pcm_${rate}`, language_code: opts.language.slice(0, 2).toLowerCase() });
    const ws = new Socket(`${WSS}/v1/text-to-dialogue/stream-input?${q}`, { headers: { "xi-api-key": cfg.apiKey } });
    const voice = opts.speaker, stability = stabilityFor(opts.tune);

    let opened = false, over = false, finishing = false, gotAudio = false, texts = 0;
    const t0 = Date.now();
    const waiting: object[] = [];
    let odd: Uint8Array | null = null;
    let quiet: ReturnType<typeof setTimeout> | null = null;

    const shut = () => { if (quiet) clearTimeout(quiet); clearTimeout(connectTimer); try { ws.close(); } catch { /* already closed */ } };
    const finish = (error?: unknown) => { if (over) return; over = true; shut(); if (error !== undefined) h.fail(error); else h.done(); };
    const send = (m: object) => { if (!over && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
    const post = (m: object) => { if (over) return; if (opened) send(m); else waiting.push(m); };

    const connectTimer = setTimeout(() => { if (!opened) finish(new Error("ElevenLabs live voice did not connect in time")); }, cfg.connectTimeoutMs ?? 2500);
    ws.on("open", () => {
      opened = true; clearTimeout(connectTimer);
      // The first message registers the one voice this connection speaks with.
      send({ voices: [voice], ...(stability !== undefined ? { voice_settings: { stability } } : {}) });
      for (const m of waiting.splice(0)) send(m);
    });
    ws.on("message", (raw) => {
      if (over) return;
      let m: { audio?: string; is_final?: boolean; error?: string; message?: string };
      try { m = JSON.parse(String(raw)); } catch { return; }
      if (m.error) { cfg.log?.("elevenlabs refused", { error: m.error, message: m.message }); finish(new Error(`ElevenLabs refused: ${m.error} ${m.message ?? ""}`.trim())); return; }
      if (m.audio) {
        let bytes: Uint8Array = Buffer.from(m.audio, "base64");
        if (odd) { const all = new Uint8Array(odd.length + bytes.length); all.set(odd); all.set(bytes, odd.length); bytes = all; odd = null; }
        if (bytes.length % 2) { odd = bytes.slice(bytes.length - 1); bytes = bytes.slice(0, bytes.length - 1); }
        if (bytes.length) {
          if (!gotAudio) cfg.log?.("elevenlabs first audio ms", Date.now() - t0);
          gotAudio = true; h.audio(bytes);
        }
        // Should the closing message never come, a quiet moment after the last text still ends the reply.
        if (finishing) { if (quiet) clearTimeout(quiet); quiet = setTimeout(() => finish(), 4000); }
      }
      if (m.is_final) finish();
    });
    const lost = (why: string) => { if (!over) { if (finishing && gotAudio) finish(); else finish(new Error(why)); } };
    ws.on("error", (e) => lost(`ElevenLabs live voice error: ${e instanceof Error ? e.message : String(e)}`));
    ws.on("close", (code) => lost(`ElevenLabs live voice closed (${code})`));
    const onAbort = () => { if (!over) { over = true; shut(); } };
    if (signal?.aborted) onAbort(); else signal?.addEventListener("abort", onAbort, { once: true });

    return {
      push(text) {
        const body = text.trim();
        if (!body || finishing) return;
        // Pieces are joined as one turn, so the voice keeps one tone across the whole reply.
        post({ inputs: [{ text: `${body} `, voice_id: voice }] });
        texts++;
      },
      flush() { if (!finishing) post({ flush: true }); },
      finish() {
        if (finishing || over) return;
        finishing = true;
        if (!texts) { finish(); return; }
        // Speaks whatever is left, sends the last audio, then is_final.
        post({ close_socket: true });
        quiet = setTimeout(() => { if (gotAudio) finish(); else finish(new Error("ElevenLabs gave no audio")); }, 8000);
      },
      close() { if (!over) { over = true; shut(); } },
    };
  }
}
