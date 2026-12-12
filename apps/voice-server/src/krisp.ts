/**
 * Krisp Voice Isolation (VIVA-tel) over its realtime WebSocket: the caller's audio goes up in 30 ms slices and comes back with
 * background voices and noise removed, before anything here listens to it. Docs and dashboard read on 2026-12-12:
 *   developers-docs.krisp.ai/docs/realtime-voice-isolation, developers.krisp.ai (Limits: mono PCM16, 30 ms frames).
 *
 * Nothing here may cost a call its hearing: until Krisp is ready, and from the moment it fails, falls behind or refuses the
 * session (for example when every concurrent slot is taken), the caller's own audio is passed on unchanged.
 */
import WebSocket from "ws";

const URL_BASE = "wss://streaming.krisp.ai/voice-isolation";
/** 30 ms at 16 kHz: Krisp ends the session on any other frame size. */
const FRAME = 480;
/** Cleaned audio this late is not waited for: the call goes on with its own audio. */
const STALL_MS = 1500;

export interface KrispConfig {
  apiKey: string; model?: string; suppression?: number;
  log?: (msg: string, extra?: unknown) => void;
  /** Test hooks. */
  socketImpl?: typeof WebSocket; connectTimeoutMs?: number; now?: () => number; url?: string;
}

export interface Cleaner {
  /** The caller's audio, as it arrives. */
  push(pcm: Int16Array): void;
  close(): void;
  /** Seconds of audio Krisp cleaned (what it bills). */
  readonly seconds: number;
  /** Whether cleaned audio is what the call hears now. */
  readonly active: boolean;
}

export class KrispVoiceIsolation {
  constructor(private readonly cfg: KrispConfig) {}

  /** `out` receives the audio the call should hear: cleaned while Krisp works, the original otherwise. */
  open(out: (pcm: Int16Array) => void): Cleaner {
    const cfg = this.cfg, Socket = cfg.socketImpl ?? WebSocket, now = cfg.now ?? Date.now;
    const ws = new Socket(`${cfg.url ?? URL_BASE}?authorization=${encodeURIComponent(`Api-Key ${cfg.apiKey}`)}`);
    let state: "connecting" | "ready" | "off" = "connecting";
    let pending = new Int16Array(0);
    let sentFrames = 0, gotFrames = 0, lastBack = now();
    let odd: Buffer | null = null;

    const off = (why: string) => {
      if (state === "off") return;
      const was = state;
      state = "off";
      clearTimeout(connectTimer);
      try { ws.close(); } catch { /* already closed */ }
      // What was sent and not yet back is lost; the caller's audio carries on from here.
      cfg.log?.("krisp off, using the caller's own audio", { why, was, sentFrames, gotFrames });
    };
    const connectTimer = setTimeout(() => { if (state === "connecting") off("did not get ready in time"); }, cfg.connectTimeoutMs ?? 3000);

    ws.on("open", () => {
      ws.send(JSON.stringify({ model: cfg.model ?? "VIVA-tel", sample_rate: 16000, suppression_level: cfg.suppression ?? 100 }));
    });
    ws.on("message", (raw, isBinary) => {
      if (state === "off") return;
      if (!isBinary) {
        let m: { type?: string; code?: string; message?: string };
        try { m = JSON.parse(String(raw)); } catch { return; }
        if (m.type === "ready") { state = "ready"; clearTimeout(connectTimer); lastBack = now(); return; }
        if (m.type === "error") { off(`refused: ${m.code ?? ""} ${m.message ?? ""}`.trim()); return; }
        return;
      }
      let buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);
      if (odd) { buf = Buffer.concat([odd, buf]); odd = null; }
      if (buf.length % 2) { odd = buf.subarray(buf.length - 1); buf = buf.subarray(0, buf.length - 1); }
      if (!buf.length) return;
      gotFrames++; lastBack = now();
      out(new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length)));
    });
    ws.on("error", (e) => off(`error: ${e instanceof Error ? e.message : String(e)}`));
    ws.on("close", (code, reason) => off(`closed ${code} ${String(reason ?? "")}`.trim()));

    return {
      push(pcm) {
        if (state !== "ready") { out(pcm); return; }
        // Krisp has stopped answering: do not let the call go deaf waiting for it.
        if (sentFrames > gotFrames && now() - lastBack > STALL_MS) { off("fell behind"); out(pcm); return; }
        const all = new Int16Array(pending.length + pcm.length);
        all.set(pending); all.set(pcm, pending.length);
        let at = 0;
        for (; at + FRAME <= all.length; at += FRAME) {
          const frame = all.slice(at, at + FRAME);
          try { ws.send(Buffer.from(frame.buffer)); sentFrames++; } catch (e) { off(`send failed: ${e instanceof Error ? e.message : e}`); out(all.slice(at)); pending = new Int16Array(0); return; }
        }
        pending = all.slice(at);
      },
      close() {
        if (state === "off") return;
        state = "off"; clearTimeout(connectTimer);
        try { ws.close(); } catch { /* already closed */ }
      },
      get seconds() { return (sentFrames * FRAME) / 16000; },
      get active() { return state === "ready"; },
    };
  }
}
