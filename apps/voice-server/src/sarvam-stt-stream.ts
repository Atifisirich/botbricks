/**
 * Sarvam's live listening (saaras:v4 over a WebSocket): the person's audio goes up while they are still speaking, and the
 * words come back almost as soon as they stop, instead of after the whole recording has been uploaded and processed.
 * Turn boundaries stay ours (our own detector says when they start and stop), so the server runs in manual mode.
 * Protocol read on 2026-12-09: docs.sarvam.ai/api/api-guides-tutorials/speech-to-text/realtime-streaming
 *
 * Nothing here may cost a call its hearing: any failure resolves to `undefined` and the caller uses the ordinary
 * upload-and-transcribe instead.
 */
import WebSocket from "ws";
import { pcmToBytes, type SttResult, type SttStreamProvider, type SttStreamSession } from "@botbricks/voice-engine";

const URL_BASE = "wss://api.sarvam.ai/speech-to-text-realtime/ws";

export interface SttStreamConfig {
  apiKey: string; model?: string; mode?: string;
  /** Test hook: replaces the WebSocket class. */
  socketImpl?: typeof WebSocket; connectTimeoutMs?: number;
}

/** Sarvam allows up to 50 key terms of 64 characters, without repeats. */
function terms(hints: string[] | undefined): string[] {
  const seen = new Map<string, string>();
  for (const h of hints ?? []) { const t = h.trim().slice(0, 64).trim(); if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t); }
  return [...seen.values()].slice(0, 50);
}

export class SarvamSttStream implements SttStreamProvider {
  constructor(private readonly cfg: SttStreamConfig) {}

  open(opts: { language: string; hints?: string[]; rate: number }, h: { partial?(text: string): void }, signal?: AbortSignal): SttStreamSession {
    const cfg = this.cfg, Socket = cfg.socketImpl ?? WebSocket;
    const model = cfg.model ?? "saaras:v4";
    const q = new URLSearchParams({
      language_code: opts.language, model, mode: cfg.mode ?? "codemix", stream_type: "fast", endpointing: "manual",
      encoding: "linear16", sample_rate: String(opts.rate === 8000 ? 8000 : 16000),
    });
    const list = model.startsWith("saaras:v4") ? terms(opts.hints) : [];
    if (list.length) q.set("keyterms", JSON.stringify(list));
    const ws = new Socket(`${URL_BASE}?${q}`, { headers: { "api-subscription-key": cfg.apiKey } });

    let opened = false, over = false, ended = false;
    const waiting: object[] = [];
    let settle: ((r: SttResult | undefined) => void) | undefined;
    let result: SttResult | undefined, resolved = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const done = (r?: SttResult) => {
      if (resolved) return; resolved = true; result = r;
      if (timer) clearTimeout(timer);
      settle?.(r);
    };
    const shut = () => { over = true; clearTimeout(connectTimer); try { ws.close(); } catch { /* already closed */ } };
    const post = (m: object) => { if (over) return; if (opened && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); else waiting.push(m); };

    const connectTimer = setTimeout(() => { if (!opened) { done(undefined); shut(); } }, cfg.connectTimeoutMs ?? 2000);
    ws.on("open", () => {
      opened = true; clearTimeout(connectTimer);
      post({ event: "speech_start" });
      for (const m of waiting.splice(0)) ws.send(JSON.stringify(m));
    });
    ws.on("message", (raw) => {
      if (over) return;
      let m: { event?: string; text?: string; language?: string };
      try { m = JSON.parse(String(raw)); } catch { return; }
      if (m.event === "transcript.partial" && typeof m.text === "string") h.partial?.(m.text);
      else if (m.event === "transcript.final") { done({ text: (m.text ?? "").trim(), ...(m.language ? { language: m.language } : {}) }); shut(); }
      else if (m.event === "error") { done(undefined); shut(); }
    });
    const lost = () => { if (!over) { done(undefined); shut(); } };
    ws.on("error", lost);
    ws.on("close", lost);
    const onAbort = () => { done(undefined); shut(); };
    if (signal?.aborted) onAbort(); else signal?.addEventListener("abort", onAbort, { once: true });

    return {
      send(pcm) { if (over || ended || !pcm.length) return; post({ event: "audio_input", audio: pcmToBytes(pcm).toString("base64") }); },
      finish(timeoutMs) {
        if (resolved) return Promise.resolve(result);
        ended = true;
        post({ event: "speech_end" });
        return new Promise<SttResult | undefined>((resolve) => {
          settle = resolve;
          timer = setTimeout(() => { done(undefined); shut(); }, timeoutMs);
        });
      },
      close() { if (!over) { done(undefined); shut(); } },
    };
  }
}
