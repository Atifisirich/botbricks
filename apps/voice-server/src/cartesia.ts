/**
 * Cartesia (Premium 2) as the agent's voice, on Sonic over its live connection. About 1 credit per character.
 * Docs read on 2026-12-16: docs.cartesia.ai/api-reference/tts/websocket, docs.cartesia.ai/use-the-api/tts-websocket/contexts.
 *
 * Each reply is one "context": its sentences are sent as they are written (continue: true) so the voice keeps one tone,
 * and an empty last piece (continue: false) ends it. Every failure is reported, so the call speaks with Sarvam instead.
 */
import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import type { Pcm, TtsProvider, TtsStreamHandlers, TtsStreamProvider, TtsStreamSession, VoiceTuning } from "@botbricks/voice-engine";
import { evenBytes, lineOverStream } from "./stream-line";

const WSS = "wss://api.cartesia.ai/tts/websocket";
export const CARTESIA_MODEL = "sonic-3.6";
export const CARTESIA_VERSION = "2026-08-14";
const RATES = [8000, 16000, 22050, 24000, 44100, 48000];

export interface CartesiaConfig {
  apiKey: string; model?: string; timeoutMs?: number;
  /** How long Cartesia may wait for more text before speaking. Sentences arrive whole, so little is needed. */
  bufferMs?: number;
  log?: (msg: string, extra?: unknown) => void;
  /** Test hook. */
  socketImpl?: typeof WebSocket; connectTimeoutMs?: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
/** Cartesia can change speed (0.6 to 1.5) and volume (0.5 to 2). */
function generation(t?: VoiceTuning): { speed?: number; volume?: number } | undefined {
  const g = { ...(t?.pace ? { speed: clamp(t.pace, 0.6, 1.5) } : {}), ...(t?.volume ? { volume: clamp(t.volume, 0.5, 2) } : {}) };
  return Object.keys(g).length ? g : undefined;
}

export class CartesiaTts implements TtsProvider {
  constructor(private readonly cfg: CartesiaConfig) {}
  synthesize(text: string, opts: { language: string; speaker: string; rate: number; tune?: VoiceTuning }, signal?: AbortSignal): Promise<Pcm> {
    return lineOverStream(new CartesiaTtsStream(this.cfg), "cartesia", text, opts, RATES, this.cfg.timeoutMs ?? 8000, signal, this.cfg.log);
  }
}

export class CartesiaTtsStream implements TtsStreamProvider {
  constructor(private readonly cfg: CartesiaConfig) {}

  open(opts: { language: string; speaker: string; rate: number; tune?: VoiceTuning }, h: TtsStreamHandlers, signal?: AbortSignal): TtsStreamSession {
    const cfg = this.cfg, Socket = cfg.socketImpl ?? WebSocket;
    const rate = RATES.includes(opts.rate) ? opts.rate : 16000;
    const ws = new Socket(WSS, { headers: { "X-API-Key": cfg.apiKey, "Cartesia-Version": CARTESIA_VERSION } });
    const contextId = randomUUID(), gen = generation(opts.tune);
    const base = {
      model_id: cfg.model ?? CARTESIA_MODEL, voice: { mode: "id", id: opts.speaker }, language: opts.language.slice(0, 2).toLowerCase(), context_id: contextId,
      output_format: { container: "raw", encoding: "pcm_s16le", sample_rate: rate }, max_buffer_delay_ms: cfg.bufferMs ?? 0, ...(gen ? { generation_config: gen } : {}),
    };

    let opened = false, over = false, finishing = false, gotAudio = false, texts = 0;
    const t0 = Date.now();
    const waiting: object[] = [];
    const even = evenBytes();
    let quiet: ReturnType<typeof setTimeout> | null = null;

    const shut = () => { if (quiet) clearTimeout(quiet); clearTimeout(connectTimer); try { ws.close(); } catch { /* already closed */ } };
    const finish = (error?: unknown) => { if (over) return; over = true; shut(); if (error !== undefined) h.fail(error); else h.done(); };
    const send = (m: object) => { if (!over && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
    const post = (m: object) => { if (over) return; if (opened) send(m); else waiting.push(m); };

    const connectTimer = setTimeout(() => { if (!opened) finish(new Error("Cartesia live voice did not connect in time")); }, cfg.connectTimeoutMs ?? 2500);
    ws.on("open", () => { opened = true; clearTimeout(connectTimer); for (const m of waiting.splice(0)) send(m); });
    ws.on("message", (raw) => {
      if (over) return;
      let m: { type?: string; data?: string; done?: boolean; title?: string; message?: string; error_code?: string; status_code?: number };
      try { m = JSON.parse(String(raw)); } catch { return; }
      if (m.type === "error") {
        cfg.log?.("cartesia refused", { code: m.error_code, status: m.status_code, message: m.message });
        finish(Object.assign(new Error(`Cartesia refused: ${m.error_code ?? m.status_code ?? ""} ${m.message ?? m.title ?? ""}`.trim()), { status: m.status_code })); return;
      }
      if (m.type === "chunk" && m.data) {
        const bytes = even(Buffer.from(m.data, "base64"));
        if (bytes.length) {
          if (!gotAudio) cfg.log?.("cartesia first audio ms", Date.now() - t0);
          gotAudio = true; h.audio(bytes);
        }
        if (finishing) { if (quiet) clearTimeout(quiet); quiet = setTimeout(() => finish(), 4000); }
      }
      if (m.type === "done") finish();
    });
    const lost = (why: string) => { if (!over) { if (finishing && gotAudio) finish(); else finish(new Error(why)); } };
    ws.on("error", (e) => lost(`Cartesia live voice error: ${e instanceof Error ? e.message : String(e)}`));
    ws.on("close", (code) => lost(`Cartesia live voice closed (${code})`));
    const stopNow = () => { if (over) return; send({ context_id: contextId, cancel: true }); over = true; shut(); };
    if (signal?.aborted) stopNow(); else signal?.addEventListener("abort", stopNow, { once: true });

    return {
      push(text) {
        const body = text.trim();
        if (!body || finishing) return;
        // Pieces are joined word for word, so each ends with a space.
        post({ ...base, transcript: `${body} `, continue: true });
        texts++;
      },
      flush() { /* Sentences are spoken as they arrive (no waiting for more text), so there is nothing to push out. */ },
      finish() {
        if (finishing || over) return;
        finishing = true;
        if (!texts) { finish(); return; }
        post({ ...base, transcript: "", continue: false });
        quiet = setTimeout(() => { if (gotAudio) finish(); else finish(new Error("Cartesia gave no audio")); }, 8000);
      },
      close: stopNow,
    };
  }
}
