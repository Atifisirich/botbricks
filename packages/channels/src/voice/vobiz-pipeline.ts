/**
 * Adapter B: Vobiz telephony + our own voice pipeline (apps/voice-server).
 *
 * Flow: start() registers the call context with the voice server (HMAC-signed), then asks Vobiz to dial with an
 * answer_url on the voice server. When the callee answers, Vobiz fetches answer_url, gets
 * <Response><Stream .../></Response>, opens a WebSocket and streams G.711 mu-law 8 kHz audio. The voice server runs the
 * conversation and, when it ends, POSTs a signed envelope to the BotBricks webhook, which handleWebhook() verifies.
 *
 * Everything that talks to Vobiz is behind the VobizApi interface; request shapes not yet confirmed against the
 * official docs are marked TODO(verify-against-docs).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { AgentSnapshot, ConversationResult, InboundEvent, StartRequest } from "../types";
import type { VoiceInfo, VoiceProvider } from "./provider";
import { CallServiceError, webhookToken, webhookTokenValid } from "./sarvam-agents";

// --- signing (shared by both sides) ------------------------------------------------------------

export const SIGNATURE_HEADER = "x-botbricks-signature";
export const TIMESTAMP_HEADER = "x-botbricks-timestamp";
export const EVENT_ID_HEADER = "x-botbricks-event-id";

/** hex HMAC-SHA256 over `${timestamp}.${body}`. */
export function signPayload(secret: string, timestamp: string, body: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}
export function signedHeaders(secret: string, body: string, eventId?: string, now: Date = new Date()): Record<string, string> {
  const ts = String(Math.floor(now.getTime() / 1000));
  return { "content-type": "application/json", [TIMESTAMP_HEADER]: ts, [SIGNATURE_HEADER]: `sha256=${signPayload(secret, ts, body)}`, ...(eventId ? { [EVENT_ID_HEADER]: eventId } : {}) };
}
/** Header names are matched case-insensitively. Rejects stale timestamps (default 5 minutes) to blunt replays. */
export function verifySignedRequest(secret: string, headers: Record<string, string | string[] | undefined>, body: string, now: Date = new Date(), toleranceSec = 300): boolean {
  const get = (n: string) => { for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === n) return Array.isArray(v) ? v[0] : v; return undefined; };
  const ts = get(TIMESTAMP_HEADER), sig = get(SIGNATURE_HEADER)?.replace(/^sha256=/, "");
  if (!ts || !sig || !secret) return false;
  const t = Number(ts);
  if (!Number.isFinite(t) || Math.abs(now.getTime() / 1000 - t) > toleranceSec) return false;
  const a = Buffer.from(sig), b = Buffer.from(signPayload(secret, ts, body));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Per-call token for Vobiz-facing URLs (answer/events/recording/ws). Same construction as the Sarvam webhook token. */
export const callToken = webhookToken;
export const callTokenValid = webhookTokenValid;

// --- XML ---------------------------------------------------------------------------------------

const xmlEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface StreamXmlOptions {
  wssUrl: string;
  /** If set, the call is recorded and Vobiz posts the recording to this URL. */
  recordCallbackUrl?: string;
  /** TODO(verify-against-docs): meaning of keepCallAlive when the WebSocket closes; the Vobiz-X-Pipecat sample uses "true". */
  keepCallAlive?: boolean;
  maxRecordSeconds?: number;
}
/** Answer XML. Attributes follow the Vobiz-X-Pipecat sample README (Stream + Record elements). */
export function buildStreamXml(o: StreamXmlOptions): string {
  const record = o.recordCallbackUrl
    ? `<Record fileFormat="wav" maxLength="${o.maxRecordSeconds ?? 3600}" recordSession="true" callbackUrl="${xmlEscape(o.recordCallbackUrl)}" callbackMethod="POST"></Record>` : "";
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${record}<Stream bidirectional="true" audioTrack="inbound" contentType="audio/x-mulaw;rate=8000" keepCallAlive="${o.keepCallAlive === false ? "false" : "true"}">${xmlEscape(o.wssUrl)}</Stream></Response>`;
}

// --- call context pushed to the voice server ---------------------------------------------------

export interface CallContext {
  tenantId: string; conversationId: string; to: string; fromNumber?: string;
  agent: AgentSnapshot; vars: Record<string, string>; businessName: string; recording: boolean;
}
/** What the voice server POSTs to the BotBricks webhook. */
export interface VoiceResultEnvelope {
  type: "call.ended" | "call.recording";
  conversationId: string;
  result?: ConversationResult;
  recordingUrl?: string;
  /** Callee asked not to be contacted: the BotBricks side must flag the contact do-not-contact. */
  doNotContact?: boolean;
}

// --- Vobiz API (isolated) ----------------------------------------------------------------------

export interface PlaceCallRequest { from: string; to: string; answerUrl: string; answerMethod: "POST"; hangupUrl?: string; }
export interface VobizApi {
  /** Dial `to` from `from`; Vobiz fetches answerUrl when answered. Returns Vobiz's request uuid. */
  placeCall(req: PlaceCallRequest): Promise<{ requestUuid: string }>;
  /** Hang up a live call by uuid. */
  hangup(callUuid: string): Promise<void>;
}
export interface VobizEnv { authId: string; authToken: string; apiBase: string; fromNumber: string }
export function vobizEnv(e: Record<string, string | undefined> = process.env): VobizEnv | null {
  const env = { authId: e.VOBIZ_AUTH_ID || "", authToken: e.VOBIZ_AUTH_TOKEN || "", apiBase: (e.VOBIZ_API_BASE || "https://api.vobiz.ai").replace(/\/$/, ""), fromNumber: e.VOBIZ_FROM_NUMBER || "" };
  return env.authId && env.authToken ? env : null;
}
export const isE164 = (n: string) => /^\+[1-9]\d{6,14}$/.test(n);

/**
 * CONFIRMED (Vobiz-X-Pipecat README, via a summarising fetch): POST {base}/api/v1/Account/{AUTH_ID}/Call/ with headers
 * X-Auth-ID, X-Auth-Token, JSON body {from, to, answer_url, answer_method:"POST"}; success is HTTP 201 with request_uuid.
 * NOT CONFIRMED: everything marked TODO(verify-against-docs) below. docs.vobiz.ai was not reachable from the build sandbox.
 */
export class HttpVobizApi implements VobizApi {
  constructor(private env: VobizEnv, private fetchImpl: typeof fetch = fetch) {}
  private headers() { return { "X-Auth-ID": this.env.authId, "X-Auth-Token": this.env.authToken, "Content-Type": "application/json" }; }
  async placeCall(req: PlaceCallRequest) {
    const url = `${this.env.apiBase}/api/v1/Account/${encodeURIComponent(this.env.authId)}/Call/`;
    const body: Record<string, string> = { from: req.from, to: req.to, answer_url: req.answerUrl, answer_method: req.answerMethod };
    // TODO(verify-against-docs): hangup_url / callback field names, machine_detection, time_limit, ring_timeout.
    if (req.hangupUrl) body.hangup_url = req.hangupUrl;
    const res = await this.fetchImpl(url, { method: "POST", headers: this.headers(), body: JSON.stringify(body) })
      .catch(() => { throw new CallServiceError("Vobiz could not be reached.", "busy"); });
    const data = (await res.json().catch(() => ({}))) as { request_uuid?: string; message?: string; error?: string };
    if (!res.ok || !data.request_uuid) {
      const msg = `Vobiz did not place the call (${res.status})${data.message || data.error ? `: ${data.message ?? data.error}` : ""}`;
      // TODO(verify-against-docs): error status codes (insufficient balance, invalid caller id).
      if (res.status === 400 || res.status === 422) throw new Error(msg);
      throw new CallServiceError(msg, res.status === 402 || res.status === 403 ? "empty" : res.status === 401 ? "down" : "busy");
    }
    return { requestUuid: data.request_uuid };
  }
  async hangup(callUuid: string) {
    // TODO(verify-against-docs): Plivo-style DELETE .../Call/{uuid}/ is assumed, not confirmed.
    await this.fetchImpl(`${this.env.apiBase}/api/v1/Account/${encodeURIComponent(this.env.authId)}/Call/${encodeURIComponent(callUuid)}/`, { method: "DELETE", headers: this.headers() }).catch(() => undefined);
  }
}

// --- the provider ------------------------------------------------------------------------------

export interface VobizPipelineConfig {
  /** Public https base URL of the voice server (VOICE_SERVER_PUBLIC_URL). */
  voiceServerUrl: string;
  /** Shared secret for signed internal + result webhooks (WEBHOOK_SIGNING_SECRET). */
  webhookSecret: string;
  /** Default caller ID (a Vobiz number, E.164). */
  fromNumber: string;
  fetchImpl?: typeof fetch;
  businessNameOf?: (tenantId: string) => string;
  recording?: boolean;
}
export function vobizPipelineConfig(e: Record<string, string | undefined> = process.env): VobizPipelineConfig | null {
  const c = { voiceServerUrl: e.VOICE_SERVER_PUBLIC_URL || "", webhookSecret: e.WEBHOOK_SIGNING_SECRET || "", fromNumber: e.VOBIZ_FROM_NUMBER || "" };
  return c.voiceServerUrl && c.webhookSecret ? c : null;
}

export class VobizPipelineProvider implements VoiceProvider {
  readonly kind = "voice" as const; readonly provider = "vobiz_pipeline";
  private results = new Map<string, ConversationResult>();
  private recordings = new Map<string, string>();
  constructor(private cfg: VobizPipelineConfig, private api: VobizApi) {}
  private base() { return this.cfg.voiceServerUrl.replace(/\/$/, ""); }
  private f = (u: string, i: RequestInit) => (this.cfg.fetchImpl ?? fetch)(u, i);

  async upsertAgent(a: AgentSnapshot) { return { providerAgentId: `pipeline:${a.agentId}@${a.version}` }; } // content travels with each call
  async deleteAgent() {}
  async listVoices(): Promise<VoiceInfo[]> { return []; } // TODO: list Sarvam Bulbul speakers

  async start(req: StartRequest) {
    const from = req.fromNumber || this.cfg.fromNumber;
    if (!isE164(from)) throw new Error("Caller ID must be a Vobiz number in E.164 format (e.g. +91...).");
    if (!isE164(req.to)) throw new Error("Destination number must be in E.164 format.");
    const ctx: CallContext = { tenantId: req.tenantId, conversationId: req.conversationId, to: req.to, fromNumber: from, agent: req.agent, vars: req.vars,
      businessName: this.cfg.businessNameOf?.(req.tenantId) ?? "the business", recording: this.cfg.recording ?? true };
    const body = JSON.stringify(ctx);
    const reg = await this.f(`${this.base()}/internal/calls`, { method: "POST", headers: signedHeaders(this.cfg.webhookSecret, body), body })
      .catch(() => { throw new CallServiceError("Voice server could not be reached.", "down"); });
    if (!reg.ok) throw new CallServiceError(`Voice server refused the call context (${reg.status}).`, "down");
    const token = callToken(this.cfg.webhookSecret, req.conversationId);
    const q = `c=${encodeURIComponent(req.conversationId)}&t=${token}`;
    await this.api.placeCall({ from, to: req.to, answerUrl: `${this.base()}/vobiz/answer?${q}`, answerMethod: "POST", hangupUrl: `${this.base()}/vobiz/events?${q}` });
    return { providerRef: req.conversationId };
  }

  /** Verifies the voice server's signed envelope. Events are idempotent by providerEventId. */
  async handleWebhook(headers: Record<string, string>, raw: string): Promise<InboundEvent[]> {
    if (!verifySignedRequest(this.cfg.webhookSecret, headers, raw)) throw new Error("invalid webhook signature");
    const env = JSON.parse(raw) as VoiceResultEnvelope;
    if (!env.conversationId) throw new Error("webhook missing conversationId");
    if (env.type === "call.recording" && env.recordingUrl) {
      this.recordings.set(env.conversationId, env.recordingUrl);
      const r = this.results.get(env.conversationId); if (r) r.recordingUrl = env.recordingUrl;
      return [{ providerEventId: `${env.conversationId}:recording`, providerRef: env.conversationId, type: "call.recording", payload: env }];
    }
    if (env.type === "call.ended" && env.result) {
      const rec = env.result.recordingUrl ?? this.recordings.get(env.conversationId);
      this.results.set(env.conversationId, { ...env.result, providerRef: env.conversationId, ...(rec ? { recordingUrl: rec } : {}) });
      return [{ providerEventId: `${env.conversationId}:end`, providerRef: env.conversationId, type: "call.ended", payload: env }];
    }
    throw new Error("unknown webhook type");
  }
  async fetchResult(ref: string): Promise<ConversationResult> {
    const r = this.results.get(ref); if (!r) throw new Error("no result received yet for " + ref); return r;
  }
  async getRecordingUrl(ref: string) { return this.recordings.get(ref) ?? this.results.get(ref)?.recordingUrl ?? null; }
}
