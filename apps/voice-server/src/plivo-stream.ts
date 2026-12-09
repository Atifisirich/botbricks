/**
 * Plivo's Koyal voice over its realtime WebSocket: one connection per reply, text in as the AI writes it, audio out as
 * it is made, so the reply keeps one tone. Docs read on 2026-12-09:
 *   plivo.com/docs/models/text-to-speech/api/realtime
 *
 * Any failure is reported to `fail`, and the call speaks the rest the ordinary way.
 */
import WebSocket from "ws";
import type { TtsStreamHandlers, TtsStreamProvider, TtsStreamSession, VoiceTuning } from "@botbricks/voice-engine";

export interface PlivoStreamConfig {
  authId: string; authToken: string; apiBase?: string; pace?: number;
  log?: (msg: string, extra?: unknown) => void;
  /** Test hook. */
  socketImpl?: typeof WebSocket; connectTimeoutMs?: number;
}

const RATES = [8000, 16000, 22050, 24000, 32000, 44100, 48000];
/** Koyal takes "hi", "te" and so on, but wants the country for English. */
const language = (code: string) => (code.startsWith("en") ? "en-IN" : code.split("-")[0]!);
const CONTEXT = "reply";

export class PlivoTtsStream implements TtsStreamProvider {
  constructor(private readonly cfg: PlivoStreamConfig) {}

  open(opts: { language: string; speaker: string; rate: number; tune?: VoiceTuning }, h: TtsStreamHandlers, signal?: AbortSignal): TtsStreamSession {
    const cfg = this.cfg, Socket = cfg.socketImpl ?? WebSocket;
    const host = (cfg.apiBase ?? "https://api.plivo.com").replace(/\/$/, "").replace(/^http/, "ws");
    const ws = new Socket(`${host}/v1/Account/${encodeURIComponent(cfg.authId)}/TTS/Realtime/`, {
      headers: { Authorization: `Basic ${Buffer.from(`${cfg.authId}:${cfg.authToken}`).toString("base64")}` },
    });
    const rate = RATES.includes(opts.rate) ? opts.rate : 16000;
    const pace = opts.tune?.pace ?? cfg.pace, volume = opts.tune?.volume;
    // Options go on the first text of the reply only.
    const first = {
      voice_id: opts.speaker, model_id: "koyal-v1", language: language(opts.language),
      output_format: { container: "raw", encoding: "pcm_s16le", sample_rate: rate },
      ...(pace ? { pace: Math.min(1.2, Math.max(0.7, pace)) } : {}),
      ...(volume ? { volume: Math.min(2, Math.max(0.5, volume)) } : {}),
    };

    let opened = false, over = false, finishing = false, gotAudio = false, texts = 0;
    const t0 = Date.now();
    const waiting: object[] = [];
    let odd: Uint8Array | null = null;
    let noEnd: ReturnType<typeof setTimeout> | null = null;

    const shut = () => { clearTimeout(connectTimer); if (noEnd) clearTimeout(noEnd); try { ws.close(); } catch { /* already closed */ } };
    const finish = (error?: unknown) => { if (over) return; over = true; shut(); if (error !== undefined) h.fail(error); else h.done(); };
    const send = (m: object) => { if (!over && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
    const post = (m: object) => { if (over) return; if (opened) send(m); else waiting.push(m); };

    const connectTimer = setTimeout(() => { if (!opened) finish(new Error("Plivo live voice did not connect in time")); }, cfg.connectTimeoutMs ?? 2500);
    ws.on("open", () => { opened = true; clearTimeout(connectTimer); for (const m of waiting.splice(0)) send(m); });
    ws.on("message", (raw, isBinary) => {
      if (over) return;
      if (isBinary) {
        // [2 bytes: context id length][context id][audio]
        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);
        if (buf.length < 2) return;
        const idLen = buf.readUInt16LE(0);
        let bytes: Uint8Array = buf.subarray(2 + idLen);
        if (odd) { const all = new Uint8Array(odd.length + bytes.length); all.set(odd); all.set(bytes, odd.length); bytes = all; odd = null; }
        if (bytes.length % 2) { odd = bytes.slice(bytes.length - 1); bytes = bytes.slice(0, bytes.length - 1); }
        if (bytes.length) {
          if (!gotAudio) cfg.log?.("plivo first audio ms", Date.now() - t0);
          gotAudio = true; h.audio(new Uint8Array(bytes));
        }
        return;
      }
      let m: { type?: string; code?: string; message?: string; reason?: string };
      try { m = JSON.parse(String(raw)); } catch { return; }
      if (m.type === "done") { finish(); return; }
      if (m.type === "error") { cfg.log?.("plivo live voice refused", { code: m.code, message: m.message }); finish(new Error(`Plivo refused: ${m.code ?? ""} ${m.message ?? ""}`.trim())); return; }
      if (m.type === "warning") cfg.log?.("plivo live voice warning", { code: m.code, message: m.message });
    });
    const lost = (why: string) => { if (!over) { if (finishing && gotAudio) finish(); else finish(new Error(why)); } };
    ws.on("error", (e) => lost(`Plivo live voice error: ${e instanceof Error ? e.message : String(e)}`));
    ws.on("close", (code) => lost(`Plivo live voice closed (${code})`));
    const onAbort = () => { if (!over) { over = true; shut(); } };
    if (signal?.aborted) onAbort(); else signal?.addEventListener("abort", onAbort, { once: true });

    return {
      push(text) {
        const body = text.trim();
        if (!body || finishing) return;
        post({ type: "text", context_id: CONTEXT, text: `${body} `, ...(texts === 0 ? first : {}) });
        texts++;
      },
      flush() { if (texts && !finishing) post({ type: "flush", context_id: CONTEXT }); },
      finish() {
        if (finishing || over) return;
        finishing = true;
        if (!texts) { finish(); return; }
        post({ type: "text", context_id: CONTEXT, finish: true });
        noEnd = setTimeout(() => { if (gotAudio) finish(); else finish(new Error("Plivo gave no audio")); }, 8000);
      },
      close() { if (!over) { over = true; shut(); } },
    };
  }
}
