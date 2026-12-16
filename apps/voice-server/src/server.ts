import type { KrispVoiceIsolation } from "./krisp";
import type { SpeechModel } from "./voice-gate";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import {
  buildStreamXml, callToken, callTokenValid, verifySignedRequest,
  type CallContext, type ConversationResult, type PlivoApi, type VoiceResultEnvelope,
} from "@botbricks/channels";
import { resample, wavWrap, type VoiceProviders } from "@botbricks/voice-engine";
import { CallEngine, RATE, speakLine, type CallEnd, type EngineConfig } from "./engine";
import { openingLine } from "./prompt";
import { deliverEnvelope } from "./deliver";
import { CallRegistry, callContextSchema, previewSchema, type CallEntry } from "./registry";
import { encodeClearAudio, encodePlayAudio, parseInbound, PcmReader } from "./wire";
import type { VoiceLibrary } from "./voice-library";

export interface ServerDeps {
  /** Shared secret (WEBHOOK_SIGNING_SECRET): signs/verifies internal + result webhooks and derives per-call tokens. */
  secret: string;
  /** Public https base URL of this server (VOICE_SERVER_PUBLIC_URL). */
  publicUrl: string;
  /** BotBricks endpoint receiving ConversationResult envelopes. */
  resultWebhookUrl: string;
  providersFor: (ctx: CallContext) => VoiceProviders;
  /** The Cartesia and Inworld voice libraries, for choosing a voice in the agent builder. */
  library?: VoiceLibrary;
  /** The AI speech detector, shared by every call. */
  speech?: SpeechModel;
  /** Krisp voice isolation (KRISP_API_KEY), used on calls of businesses that have it switched on. */
  krisp?: KrispVoiceIsolation;
  plivo?: PlivoApi;
  fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void>;
  engineConfig?: Partial<EngineConfig>; now?: () => number;
  webhookAttempts?: number; webhookBaseDelayMs?: number;
  log?: (msg: string, extra?: unknown) => void;
}

/** Sample rate for hearing a voice at full quality. */
const STUDIO_RATE = 24000;

type Fields = Record<string, string>;
const pick = (b: Fields, names: string[]) => { for (const n of names) { const k = Object.keys(b).find((x) => x.toLowerCase() === n.toLowerCase()); if (k && b[k]) return b[k]; } return undefined; };

async function readBody(req: IncomingMessage, limit = 1_000_000): Promise<string> {
  const chunks: Buffer[] = []; let n = 0;
  for await (const c of req) { n += (c as Buffer).length; if (n > limit) throw new Error("body too large"); chunks.push(c as Buffer); }
  return Buffer.concat(chunks).toString("utf8");
}
/** Plivo posts callbacks form-encoded; JSON is accepted too. */
function parseFields(raw: string, contentType: string | undefined): Fields {
  try {
    if ((contentType ?? "").includes("json") || raw.trim().startsWith("{")) {
      const j = JSON.parse(raw) as Record<string, unknown>;
      return Object.fromEntries(Object.entries(j).filter(([, v]) => typeof v === "string" || typeof v === "number").map(([k, v]) => [k, String(v)]));
    }
  } catch { return {}; }
  return Object.fromEntries(new URLSearchParams(raw));
}

const NO_CONNECT: Record<string, ConversationResult["status"]> = { no_answer: "no_answer", noanswer: "no_answer", "no-answer": "no_answer", timeout: "no_answer", busy: "busy", failed: "failed", rejected: "failed", cancel: "failed", canceled: "failed", cancelled: "failed" };
const ENDED = new Set(["completed", "hangup", "ended", "complete"]);
/** Why a call that ended without ever opening a stream did not connect. */
function unanswered(f: Fields): ConversationResult["status"] {
  const cause = (pick(f, ["HangupCauseName", "HangupCause"]) ?? "").toLowerCase();
  if (cause.includes("busy")) return "busy";
  return /no.?answer|timeout|timed out|cancel/.test(cause) ? "no_answer" : "failed";
}

export function createVoiceServer(d: ServerDeps) {
  const registry = new CallRegistry(undefined, d.now);
  const sessions = new Map<string, { engine: CallEngine; ws: WebSocket }>();
  const log = d.log ?? (() => undefined);
  const base = d.publicUrl.replace(/\/$/, "");
  const wsBase = base.replace(/^http/, "ws");
  const q = (id: string) => `c=${encodeURIComponent(id)}&t=${callToken(d.secret, id)}`;
  const deliver = (env: VoiceResultEnvelope) => deliverEnvelope(env, { url: d.resultWebhookUrl, secret: d.secret, fetchImpl: d.fetchImpl, sleep: d.sleep, attempts: d.webhookAttempts, baseDelayMs: d.webhookBaseDelayMs, log });

  const finalize = async (entry: CallEntry, end: CallEnd) => {
    if (entry.finalized) return;
    entry.finalized = true;
    sessions.delete(entry.ctx.conversationId);
    // A practice talk in the builder is not a call: nothing to report back, only what it cost, in the log.
    if (entry.ctx.browser) { log("browser talk ended", { tenant: entry.ctx.tenantId, agent: entry.ctx.agent.agentId, seconds: end.result.usage.rawSeconds, costPaise: end.result.usage.providerCostPaise }); return; }
    const result = entry.recordingUrl ? { ...end.result, recordingUrl: entry.recordingUrl } : end.result;
    await deliver({ type: "call.ended", conversationId: entry.ctx.conversationId, result, doNotContact: end.doNotContact });
  };
  const finalizeWithoutCall = (entry: CallEntry, status: ConversationResult["status"]) => {
    const at = new Date((d.now ?? Date.now)()).toISOString();
    return finalize(entry, { reason: "error", doNotContact: false, result: { providerRef: entry.ctx.conversationId, status, turns: [], extracted: {}, usage: { unit: "minute", rawSeconds: 0, connected: false, providerCostPaise: 0 }, startedAt: at, endedAt: at } });
  };

  const send = (res: ServerResponse, code: number, body = "", type = "text/plain") => { res.writeHead(code, { "content-type": type }); res.end(body); };

  const http = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://x");
      if (req.method === "GET" && url.pathname === "/health") return send(res, 200, "ok");
      if (req.method !== "POST") return send(res, 405);
      const raw = await readBody(req);

      if (url.pathname === "/internal/calls") {
        if (!verifySignedRequest(d.secret, req.headers, raw, new Date((d.now ?? Date.now)()))) return send(res, 401, "bad signature");
        const parsed = callContextSchema.safeParse(JSON.parse(raw));
        if (!parsed.success) return send(res, 400, "invalid call context");
        registry.register(parsed.data as CallContext);
        return send(res, 204);
      }

      if (url.pathname === "/internal/preview") {
        if (!verifySignedRequest(d.secret, req.headers, raw, new Date((d.now ?? Date.now)()))) return send(res, 401, "bad signature");
        const p = previewSchema.safeParse(JSON.parse(raw));
        if (!p.success) return send(res, 400, "invalid preview");
        const { text, language, speaker, tune, phone } = p.data;
        // The same voice code as a call. Full quality unless the phone version is asked for, which starts from what a call sends.
        const rate = phone ? RATE : STUDIO_RATE;
        const pcm = await d.providersFor({} as CallContext).tts.synthesize(text, { language: `${language}-IN`, speaker, rate, tune });
        res.writeHead(200, { "content-type": "audio/wav" });
        return void res.end(phone ? wavWrap(resample(pcm, RATE, 8000), 8000) : wavWrap(pcm, STUDIO_RATE));
      }

      if (url.pathname === "/internal/voices") {
        if (!verifySignedRequest(d.secret, req.headers, raw, new Date((d.now ?? Date.now)()))) return send(res, 401, "bad signature");
        const company = (JSON.parse(raw) as { company?: string }).company;
        if (company !== "cartesia" && company !== "inworld") return send(res, 400, "unknown company");
        const voices = d.library?.list(company);
        if (!voices) return send(res, 404, "not set up");
        try { return send(res, 200, JSON.stringify(await voices), "application/json"); } catch (e) {
          log("voice library failed", { company, error: e instanceof Error ? e.message : String(e) });
          return send(res, 502, "the company did not answer");
        }
      }

      const id = url.searchParams.get("c") ?? "", tok = url.searchParams.get("t") ?? "";
      if (!id || !tok || !callTokenValid(d.secret, id, tok)) return send(res, 401, "bad token");
      const entry = registry.get(id);
      if (!entry) return send(res, 404, "unknown call");
      const f = parseFields(raw, req.headers["content-type"]);
      const callId = pick(f, ["CallUUID", "call_uuid", "CallSid"]);
      if (callId) registry.bindCallId(callId, id);

      if (url.pathname === "/plivo/answer") {
        // Idempotent: Plivo may fetch the answer URL again; it always gets the same XML.
        // Make the opening line now, while the audio stream is still connecting, so the person is not met with silence.
        if (!entry.opening) {
          entry.opening = speakLine(d.providersFor(entry.ctx), entry.ctx, openingLine(entry.ctx), entry.ctx.agent.languages[0] ?? "en");
          entry.opening.catch((e: unknown) => log("opening not ready", e instanceof Error ? e.message : e));
        }
        const xml = buildStreamXml({ wssUrl: `${wsBase}/ws?${q(id)}`, ...(entry.ctx.recording ? { recordCallbackUrl: `${base}/plivo/recording?${q(id)}` } : {}), maxRecordSeconds: entry.ctx.agent.maxDurationSec + 60, noiseCancellation: entry.ctx.agent.noiseCancellation });
        return send(res, 200, xml, "text/xml");
      }

      if (url.pathname === "/plivo/events") {
        // Machine detection posts here too, with Machine=true while the call is still "in-progress".
        const machine = pick(f, ["Machine"])?.toLowerCase() === "true";
        const status = machine ? "machine" : (pick(f, ["CallStatus", "call_status", "status"]) ?? "").toLowerCase();
        const key = `${callId ?? ""}:${status}`;
        if (entry.seenEvents.has(key)) return send(res, 200, "duplicate");
        entry.seenEvents.add(key);
        const live = sessions.get(id);
        if (machine) { if (live) void live.engine.voicemailDetected(); }
        else if (ENDED.has(status)) {
          if (live) void live.engine.end("remote_hangup");
          else if (!entry.finalized) void finalizeWithoutCall(entry, unanswered(f));
        } else if (NO_CONNECT[status] && !live && !entry.finalized) void finalizeWithoutCall(entry, NO_CONNECT[status]!);
        return send(res, 200, "ok");
      }

      if (url.pathname === "/plivo/recording") {
        const rec = pick(f, ["RecordUrl", "record_url", "recording_url", "RecordingUrl", "url"]);
        if (!rec) return send(res, 400, "no recording url");
        if (entry.recordingUrl === rec) return send(res, 200, "duplicate");
        entry.recordingUrl = rec;
        if (entry.finalized) void deliver({ type: "call.recording", conversationId: id, recordingUrl: rec }); // after the result: send as an update
        return send(res, 200, "ok");
      }
      return send(res, 404);
    } catch (e) {
      log("request failed", e instanceof Error ? e.message : e);
      return send(res, 400, "bad request");
    }
  });

  // --- WebSocket ----------------------------------------------------------------------------------
  const wss = new WebSocketServer({ noServer: true });
  http.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://x");
    const id = url.searchParams.get("c"), tok = url.searchParams.get("t") ?? "";
    // The token is required: without it nobody can open a stream onto a call. A browser talk only on its own path, and
    // a phone call never on that one.
    const entry = id && callTokenValid(d.secret, id, tok) ? registry.get(id) : undefined;
    const browser = url.pathname === "/browser";
    if (!entry || (url.pathname !== "/ws" && !browser) || browser !== !!entry.ctx.browser) { socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n"); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => (browser ? onBrowser(ws, id!) : onConnection(ws, id!)));
  });

  function onConnection(ws: WebSocket, id: string) {
    const entry = registry.get(id)!;
    let engine: CallEngine | null = null, streamId: string | undefined, callId: string | undefined;
    const pcm = new PcmReader();
    const safe = (s: string) => { if (ws.readyState === ws.OPEN) ws.send(s); };
    ws.on("message", (data) => {
      const m = parseInbound(data.toString());
      if (!m) return;
      if (m.type === "start") {
        if (engine || sessions.has(id) || entry.finalized) { ws.close(1008, "duplicate stream"); return; }
        streamId = m.streamId; callId = m.callId;
        if (callId) registry.bindCallId(callId, id);
        engine = new CallEngine({
          ctx: entry.ctx, providers: d.providersFor(entry.ctx), config: { helloWaitMs: 2_000, ...d.engineConfig }, now: d.now, log, opening: entry.opening, speech: d.speech, krisp: d.krisp,
          transport: {
            sendFrame: (fr) => safe(encodePlayAudio(fr, streamId)),
            clearAudio: () => safe(encodeClearAudio(streamId)),
            // Closing the stream ends the call (keepCallAlive); the API hangup covers a socket that lingers.
            hangup: () => { if (callId && d.plivo) void d.plivo.hangup(callId).catch(() => undefined); setTimeout(() => ws.close(), 200).unref(); },
          },
        });
        sessions.set(id, { engine, ws });
        void engine.done.then((end) => finalize(entry, end));
        engine.start().catch((e: unknown) => log("call start failed", e instanceof Error ? e.message : e));
      } else if (m.type === "media") engine?.onAudio(pcm.read(m.audio));
      else if (m.type === "dtmf") void engine?.onKey(m.digit);
      else if (m.type === "stop") void engine?.end("remote_hangup");
    });
    ws.on("close", () => { void engine?.end("remote_hangup"); });
    ws.on("error", () => { void engine?.end("remote_hangup"); });
  }

  /**
   * A practice talk from the agent builder. The browser sends the microphone as 16-bit, 16 kHz mono samples (binary
   * messages) and gets the agent's voice back the same way; text messages carry "clear" (stop what is playing: the person
   * spoke over her) and the words so far, so the page can show them.
   */
  function onBrowser(ws: WebSocket, id: string) {
    const entry = registry.get(id)!;
    if (sessions.has(id) || entry.finalized) { ws.close(1008, "already used"); return; }
    const pcm = new PcmReader();
    const safe = (m: string | Uint8Array) => { if (ws.readyState === ws.OPEN) ws.send(m); };
    const engine = new CallEngine({
      ctx: entry.ctx, providers: d.providersFor(entry.ctx), config: { helloWaitMs: 1_000, ...d.engineConfig }, now: d.now, log, speech: d.speech,
      transport: {
        sendFrame: (fr) => safe(fr),
        clearAudio: () => safe(JSON.stringify({ type: "clear" })),
        hangup: () => { setTimeout(() => { safe(JSON.stringify({ type: "ended" })); ws.close(); }, 1500).unref(); },
      },
    });
    sessions.set(id, { engine, ws });
    let shown = "";
    const showWords = () => {
      const msg = JSON.stringify({ type: "transcript", turns: engine.transcript.filter((x) => x.role !== "system").map((x) => ({ role: x.role, text: x.text })) });
      if (msg !== shown) { shown = msg; safe(msg); }
    };
    const words = setInterval(showWords, 400);
    void engine.done.then((end) => { clearInterval(words); showWords(); return finalize(entry, end); });
    engine.start().catch((e: unknown) => log("browser talk failed to start", e instanceof Error ? e.message : e));
    ws.on("message", (data, binary) => {
      if (!binary) { try { if ((JSON.parse(data.toString()) as { type?: string }).type === "stop") void engine.end("remote_hangup"); } catch { /* ignore */ } return; }
      const b = data as Buffer;
      engine.onAudio(pcm.read(new Uint8Array(b.buffer, b.byteOffset, b.byteLength)));
    });
    ws.on("close", () => { clearInterval(words); void engine.end("remote_hangup"); });
    ws.on("error", () => { clearInterval(words); void engine.end("remote_hangup"); });
  }

  return {
    http: http as Server, registry, sessions,
    listen: (port: number) => new Promise<number>((r) => http.listen(port, () => r((http.address() as { port: number }).port))),
    close: () => new Promise<void>((r) => { for (const c of wss.clients) c.terminate(); wss.close(); http.close(() => r()); http.closeAllConnections?.(); }),
  };
}
