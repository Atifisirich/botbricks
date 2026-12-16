/**
 * Adapter B: Plivo telephony + our own voice pipeline (apps/voice-server).
 *
 * Flow: start() registers the call context with the voice server (HMAC-signed), then asks Plivo to dial with an
 * answer_url on the voice server. When the callee answers, Plivo fetches answer_url, gets
 * <Response><Stream .../></Response>, opens a WebSocket and streams 16-bit 16 kHz audio. The voice server runs the
 * conversation and, when it ends, POSTs a signed envelope to the BotBricks webhook, which handleWebhook() verifies.
 *
 * Request and XML shapes follow plivo.com/docs (read 7 Dec 2026). Not yet exercised against a live Plivo call.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { AgentSnapshot, ConversationResult, InboundEvent, StartRequest } from "../types";
import type { VoiceInfo, VoiceProvider } from "./provider";
import { pipelineVoices } from "./pipeline-voices";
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

/** Per-call token for Plivo-facing URLs (answer/events/recording/ws). Same construction as the Sarvam webhook token. */
export const callToken = webhookToken;
export const callTokenValid = webhookTokenValid;

// --- XML ---------------------------------------------------------------------------------------

const xmlEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface StreamXmlOptions {
  wssUrl: string;
  /** If set, the call is recorded and Plivo posts the recording to this URL. */
  recordCallbackUrl?: string;
  maxRecordSeconds?: number;
  /** Plivo's background noise and voice cancellation, strength 60 to 100. Absent: off. */
  noiseCancellation?: number;
}
/** The super admin's noise cancellation strength for one business (a number 60 to 100); no row means off. */
export const noiseCancelKey = (tenantId: string) => `noise_cancel:${tenantId}`;
/** The super admin's price for short answered calls on one business: {"seconds": 30, "paise": 300}; no row means none. */
export const shortCallKey = (tenantId: string) => `short_call:${tenantId}`;
/** The AI for a business's calls: "sarvam-105b" (default), "sarvam-105b-conversations", "gemini", or "gemini-notes" (Sarvam 105B talks, Gemini reads the call afterwards). */
export const llmKey = (tenantId: string) => `llm:${tenantId}`;
export const LLM_CHOICES = ["sarvam-105b", "sarvam-105b-conversations", "gemini-notes", "gemini"] as const;
/** The super admin's switch for Krisp voice isolation on one business (true); no row means off. */
export const krispKey = (tenantId: string) => `krisp:${tenantId}`;
export const NOISE_CANCEL_MIN = 60, NOISE_CANCEL_MAX = 100, NOISE_CANCEL_DEFAULT = 85;
/** Answer XML. keepCallAlive makes the stream the whole call: it ends when the WebSocket closes. */
export function buildStreamXml(o: StreamXmlOptions): string {
  const record = o.recordCallbackUrl
    ? `<Record fileFormat="wav" maxLength="${o.maxRecordSeconds ?? 3600}" recordSession="true" redirect="false" callbackUrl="${xmlEscape(o.recordCallbackUrl)}" callbackMethod="POST"/>` : "";
  const level = o.noiseCancellation;
  const clean = level !== undefined && level >= NOISE_CANCEL_MIN && level <= NOISE_CANCEL_MAX ? ` noiseCancellation="true" noiseCancellationLevel="${Math.round(level)}"` : "";
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${record}<Stream bidirectional="true" audioTrack="inbound" contentType="audio/x-l16;rate=16000" keepCallAlive="true"${clean}>${xmlEscape(o.wssUrl)}</Stream></Response>`;
}

// --- call context pushed to the voice server ---------------------------------------------------

export interface CallContext {
  tenantId: string; conversationId: string; to: string; fromNumber?: string;
  agent: AgentSnapshot; vars: Record<string, string>; businessName: string; recording: boolean;
  /** A practice talk in the agent builder, over the browser's microphone: no phone, nothing saved, no result sent back. */
  browser?: boolean;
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

// --- Plivo API (isolated) ----------------------------------------------------------------------

export interface PlaceCallRequest { from: string; to: string; answerUrl: string; answerMethod: "POST"; hangupUrl?: string; machineDetectionUrl?: string; }
export interface PlivoApi {
  /** Dial `to` from `from`; Plivo fetches answerUrl when answered. Returns Plivo's request uuid. */
  placeCall(req: PlaceCallRequest): Promise<{ requestUuid: string }>;
  /** Hang up a live call by uuid. */
  hangup(callUuid: string): Promise<void>;
}
export interface PlivoEnv { authId: string; authToken: string; apiBase: string; fromNumber: string }
export function plivoEnv(e: Record<string, string | undefined> = process.env): PlivoEnv | null {
  const env = { authId: e.PLIVO_AUTH_ID || "", authToken: e.PLIVO_AUTH_TOKEN || "", apiBase: (e.PLIVO_API_BASE || "https://api.plivo.com").replace(/\/$/, ""), fromNumber: e.PLIVO_FROM_NUMBER || "" };
  return env.authId && env.authToken ? env : null;
}
export const isE164 = (n: string) => /^\+[1-9]\d{6,14}$/.test(n);

export interface PlivoNumber { e164: string; numberType: "landline" | "mobile"; region: string; alias: string }
/** The numbers rented on the Plivo account (GET /Number/). Throws with a readable reason when Plivo cannot be read. */
export async function listPlivoNumbers(env: PlivoEnv, fetchImpl: typeof fetch = fetch): Promise<PlivoNumber[]> {
  const out: PlivoNumber[] = [];
  const auth = `Basic ${Buffer.from(`${env.authId}:${env.authToken}`).toString("base64")}`;
  for (let offset = 0; offset < 200; offset += 20) {
    const res = await fetchImpl(`${env.apiBase}/v1/Account/${encodeURIComponent(env.authId)}/Number/?limit=20&offset=${offset}`,
      { headers: { Authorization: auth }, signal: AbortSignal.timeout(8000), cache: "no-store" })
      .catch(() => { throw new Error("Plivo could not be reached."); });
    if (!res.ok) throw new Error(res.status === 401 ? "Plivo rejected the Auth ID or Auth Token." : `Plivo could not list the numbers (${res.status}).`);
    const data = (await res.json()) as { objects?: { number?: string; type?: string; number_type?: string; region?: string; alias?: string | null }[]; meta?: { next?: string | null } };
    for (const n of data.objects ?? []) {
      const e164 = `+${String(n.number ?? "").replace(/\D/g, "")}`;
      if (isE164(e164)) out.push({ e164, numberType: /mobile/i.test(`${n.type} ${n.number_type}`) ? "mobile" : "landline", region: n.region ?? "", alias: n.alias ?? "" });
    }
    if (!data.meta?.next) break;
  }
  return out;
}

export class HttpPlivoApi implements PlivoApi {
  constructor(private env: PlivoEnv, private fetchImpl: typeof fetch = fetch) {}
  private headers() { return { Authorization: `Basic ${Buffer.from(`${this.env.authId}:${this.env.authToken}`).toString("base64")}`, "Content-Type": "application/json" }; }
  private callsUrl() { return `${this.env.apiBase}/v1/Account/${encodeURIComponent(this.env.authId)}/Call/`; }
  async placeCall(req: PlaceCallRequest) {
    // Plivo takes numbers as country code + number, without the "+".
    const body: Record<string, string> = { from: req.from.replace(/^\+/, ""), to: req.to.replace(/^\+/, ""), answer_url: req.answerUrl, answer_method: req.answerMethod };
    if (req.hangupUrl) { body.hangup_url = req.hangupUrl; body.hangup_method = "POST"; }
    // With a callback URL, detection runs alongside the call instead of delaying the answer.
    if (req.machineDetectionUrl) { body.machine_detection = "true"; body.machine_detection_url = req.machineDetectionUrl; body.machine_detection_method = "POST"; }
    const res = await this.fetchImpl(this.callsUrl(), { method: "POST", headers: this.headers(), body: JSON.stringify(body) })
      .catch(() => { throw new CallServiceError("Plivo could not be reached.", "busy"); });
    const data = (await res.json().catch(() => ({}))) as { request_uuid?: string; message?: string; error?: string };
    if (!res.ok || !data.request_uuid) {
      const why = data.error ?? data.message;
      const msg = `Plivo did not place the call (${res.status})${why ? `: ${why}` : ""}`;
      if (res.status === 400 || res.status === 422) throw new Error(msg);
      throw new CallServiceError(msg, res.status === 402 || res.status === 403 ? "empty" : res.status === 401 ? "down" : "busy");
    }
    return { requestUuid: data.request_uuid };
  }
  async hangup(callUuid: string) {
    // Without a uuid this endpoint would hang up every call on the account.
    if (!callUuid) return;
    await this.fetchImpl(`${this.callsUrl()}${encodeURIComponent(callUuid)}/`, { method: "DELETE", headers: this.headers() }).catch(() => undefined);
  }
}

// --- hearing a voice before choosing it ---------------------------------------------------------

export interface VoicePreview {
  text: string; language: string; speaker: string;
  tune?: { pace?: number; volume?: number; pitch?: number; expressiveness?: number };
  /** Narrow the sound to what a phone line carries. */
  phone?: boolean;
}
/** A WAV made by the voice server with the same voice code a call uses. */
export async function previewVoice(cfg: Pick<PlivoPipelineConfig, "voiceServerUrl" | "webhookSecret">, p: VoicePreview, fetchImpl: typeof fetch = fetch): Promise<Uint8Array> {
  const body = JSON.stringify(p);
  const res = await fetchImpl(`${cfg.voiceServerUrl.replace(/\/$/, "")}/internal/preview`, { method: "POST", headers: signedHeaders(cfg.webhookSecret, body), body, signal: AbortSignal.timeout(25_000) });
  if (!res.ok) throw new Error(`voice preview failed (${res.status}): ${(await res.text().catch(() => "")).slice(0, 200)}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** One voice in Cartesia's or Inworld's library, as the voice server reads it from the company. */
export interface LibraryVoiceInfo {
  id: string; name: string; description: string; gender: "female" | "male" | "neutral";
  language: string; region?: string; tagline?: string; alsoSpeaks?: string[];
}
/** The whole voice library of a premium company, through the voice server (which holds the keys). */
export async function voiceLibrary(cfg: Pick<PlivoPipelineConfig, "voiceServerUrl" | "webhookSecret">, company: "cartesia" | "inworld", fetchImpl: typeof fetch = fetch): Promise<LibraryVoiceInfo[]> {
  const body = JSON.stringify({ company });
  const res = await fetchImpl(`${cfg.voiceServerUrl.replace(/\/$/, "")}/internal/voices`, { method: "POST", headers: signedHeaders(cfg.webhookSecret, body), body, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`voice library failed (${res.status}): ${(await res.text().catch(() => "")).slice(0, 200)}`);
  return await res.json() as LibraryVoiceInfo[];
}

// --- the provider ------------------------------------------------------------------------------

export interface PlivoPipelineConfig {
  /** Public https base URL of the voice server (VOICE_SERVER_PUBLIC_URL). */
  voiceServerUrl: string;
  /** Shared secret for signed internal + result webhooks (WEBHOOK_SIGNING_SECRET). */
  webhookSecret: string;
  /** Default caller ID (a Plivo number, E.164). */
  fromNumber: string;
  fetchImpl?: typeof fetch;
  businessNameOf?: (tenantId: string) => string;
  recording?: boolean;
}
export function plivoPipelineConfig(e: Record<string, string | undefined> = process.env): PlivoPipelineConfig | null {
  const c = { voiceServerUrl: e.VOICE_SERVER_PUBLIC_URL || "", webhookSecret: e.WEBHOOK_SIGNING_SECRET || "", fromNumber: e.PLIVO_FROM_NUMBER || "" };
  return c.voiceServerUrl && c.webhookSecret && c.fromNumber ? c : null;
}

export class PlivoPipelineProvider implements VoiceProvider {
  readonly kind = "voice" as const; readonly provider = "plivo_pipeline";
  private results = new Map<string, ConversationResult>();
  private recordings = new Map<string, string>();
  constructor(private cfg: PlivoPipelineConfig, private api: PlivoApi) {}
  private base() { return this.cfg.voiceServerUrl.replace(/\/$/, ""); }
  private f = (u: string, i: RequestInit) => (this.cfg.fetchImpl ?? fetch)(u, i);

  async upsertAgent(a: AgentSnapshot) { return { providerAgentId: `pipeline:${a.agentId}@${a.version}` }; } // content travels with each call
  async deleteAgent() {}
  async listVoices(): Promise<VoiceInfo[]> { return pipelineVoices(); }

  async start(req: StartRequest) {
    const from = req.fromNumber || this.cfg.fromNumber;
    if (!isE164(from)) throw new Error("Caller ID must be a Plivo number in E.164 format (e.g. +91...).");
    if (!isE164(req.to)) throw new Error("Destination number must be in E.164 format.");
    const ctx: CallContext = { tenantId: req.tenantId, conversationId: req.conversationId, to: req.to, fromNumber: from, agent: req.agent, vars: req.vars,
      businessName: req.vars.business_name || this.cfg.businessNameOf?.(req.tenantId) || "the business", recording: this.cfg.recording ?? true };
    const body = JSON.stringify(ctx);
    const reg = await this.f(`${this.base()}/internal/calls`, { method: "POST", headers: signedHeaders(this.cfg.webhookSecret, body), body })
      .catch(() => { throw new CallServiceError("Voice server could not be reached.", "down"); });
    if (!reg.ok) throw new CallServiceError(`Voice server refused the call context (${reg.status}).`, "down");
    const token = callToken(this.cfg.webhookSecret, req.conversationId);
    const q = `c=${encodeURIComponent(req.conversationId)}&t=${token}`;
    const events = `${this.base()}/plivo/events?${q}`;
    await this.api.placeCall({ from, to: req.to, answerUrl: `${this.base()}/plivo/answer?${q}`, answerMethod: "POST", hangupUrl: events });
    // No Plivo machine detection: it flagged people who answered as machines and cut the call mid-greeting.
    // The voice server still recognises voicemail greetings from what it hears.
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
