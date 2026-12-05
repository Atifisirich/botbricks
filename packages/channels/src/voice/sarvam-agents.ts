/**
 * Adapter A: Sarvam Voice Agents (managed). Ported from the Edcruiter project's placeSarvamCall / finishLiveCall.
 * One Sarvam "app" holds a generic instruction template; every call sends tenant/agent content as agent_variables.
 * See docs/sarvam-app-instructions.md for the text to paste into the Sarvam dashboard.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { AgentSnapshot, ConversationResult, InboundEvent, StartRequest, Turn } from "../types";
import type { VoiceInfo, VoiceProvider } from "./provider";

export interface SarvamAgentsEnv {
  apiKey: string; orgId: string; workspaceId: string; appId: string; appVersion: number; connectionId: string; agentNumber: string;
  /** Public base URL of the web app (for webhooks) and secret used to sign per-call webhook tokens. */
  appUrl: string; webhookSecret: string; fetchImpl?: typeof fetch;
  /** Voices the builder offers. Each voice is its own Sarvam app (a copy of the main app with a different speaker). */
  voices?: SarvamVoice[];
}

/** A selectable voice. Without appId/appVersion it uses the main SARVAM_APP_ID / SARVAM_APP_VERSION app. */
export interface SarvamVoice { id: string; name: string; languages: string[]; appId?: string; appVersion?: number }
/** Languages the Sarvam agent speaks (Bulbul / Saarika). */
export const SARVAM_LANGUAGES = ["en", "hi", "te", "ta", "kn", "ml", "mr", "bn", "gu", "pa"];
export const SARVAM_DEFAULT_VOICE_ID = "sarvam-default";

/**
 * Voices from SARVAM_VOICES, a JSON list like
 *   [{"id":"simran","name":"Simran (female)","languages":["en","hi","te"]},
 *    {"id":"arjun","name":"Arjun (male)","languages":["en","hi"],"appId":"botbricks-xxxx","appVersion":1}]
 * Invalid or missing JSON gives the one default voice of the main app, named by SARVAM_DEFAULT_VOICE_NAME.
 */
export function sarvamVoices(e: Record<string, string | undefined> = process.env): SarvamVoice[] {
  const fallback: SarvamVoice[] = [{ id: SARVAM_DEFAULT_VOICE_ID, name: e.SARVAM_DEFAULT_VOICE_NAME || "Simran (female)", languages: SARVAM_LANGUAGES }];
  if (!e.SARVAM_VOICES) return fallback;
  try {
    const raw = JSON.parse(e.SARVAM_VOICES) as unknown;
    if (!Array.isArray(raw)) return fallback;
    const out: SarvamVoice[] = [];
    for (const v of raw as Record<string, unknown>[]) {
      if (!v || typeof v.id !== "string" || !v.id.trim() || typeof v.name !== "string") continue;
      const langs = Array.isArray(v.languages) ? v.languages.filter((l): l is string => typeof l === "string") : SARVAM_LANGUAGES;
      out.push({ id: v.id.trim(), name: v.name, languages: langs.length ? langs : SARVAM_LANGUAGES,
        ...(typeof v.appId === "string" && v.appId ? { appId: v.appId } : {}),
        ...(Number.isInteger(v.appVersion) && (v.appVersion as number) > 0 ? { appVersion: v.appVersion as number } : {}) });
    }
    return out.length ? out : fallback;
  } catch { return fallback; }
}
export function sarvamAgentsEnv(e: Record<string, string | undefined> = process.env): SarvamAgentsEnv | null {
  const env = { apiKey: e.SARVAM_API_KEY || "", orgId: e.SARVAM_ORG_ID || "", workspaceId: e.SARVAM_WORKSPACE_ID || "", appId: e.SARVAM_APP_ID || "",
    appVersion: Number(e.SARVAM_APP_VERSION || "1"), connectionId: e.SARVAM_CONNECTION_ID || "", agentNumber: e.SARVAM_AGENT_NUMBER || "",
    appUrl: e.APP_BASE_URL || "", webhookSecret: e.WEBHOOK_SIGNING_SECRET || "", voices: sarvamVoices(e) };
  return env.apiKey && env.orgId && env.workspaceId && env.appId && env.connectionId && env.agentNumber && env.appUrl && env.webhookSecret ? env : null;
}

/** Thrown when Sarvam would not take the call; nothing was dialled. 'empty' = out of credit, 'busy' = retry later, 'down' = needs fixing. */
export class CallServiceError extends Error {
  constructor(message: string, readonly kind: "busy" | "down" | "empty") { super(message); this.name = "CallServiceError"; }
}

export const webhookToken = (secret: string, conversationId: string) =>
  createHmac("sha256", secret).update(`conversation:${conversationId}`).digest("base64url");
export function webhookTokenValid(secret: string, conversationId: string, token: string) {
  const a = Buffer.from(token), b = Buffer.from(webhookToken(secret, conversationId));
  return a.length === b.length && timingSafeEqual(a, b);
}

const LANG_NAME: Record<string, string> = { en: "English", hi: "Hindi", te: "Telugu", ur: "Urdu", ta: "Tamil", kn: "Kannada", ml: "Malayalam", mr: "Marathi", bn: "Bengali", gu: "Gujarati", pa: "Punjabi" };

/** Variables read by the Sarvam app's instructions: all already filled in, plain text. */
export function agentVariables(a: AgentSnapshot, businessName: string, vars: Record<string, string>): Record<string, string> {
  const fill = (t: string) => t.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => vars[k] ?? "");
  const fields = a.fields.map(f => `- ${f.label} (${f.key}, ${f.type}${f.options ? ": " + f.options.join("/") : ""})`).join("\n");
  return {
    agent_name: a.name, business_name: businessName,
    language: LANG_NAME[a.languages[0] ?? "en"] ?? "English",
    languages: a.languages.map(l => LANG_NAME[l] ?? l).join(", "),
    opening_line: fill(a.openingLine), instructions: fill(a.instructions),
    knowledge: a.knowledge.join("\n\n").slice(0, 12000) || "Nothing extra. If asked something you do not know, say the team will follow up.",
    data_to_collect: fields || "None.", outcomes: a.outcomes.join(", "), max_minutes: String(Math.max(1, Math.round(a.maxDurationSec / 60))),
    transfer_number: a.transferNumber ?? "",
    // Contact variables are merged into opening_line/instructions above. Sarvam rejects any variable the app does not declare.
  };
}

export function statusFromSarvam(s: unknown): ConversationResult["status"] {
  return s === "connected" ? "completed" : s === "no_answer" ? "no_answer" : s === "busy" ? "busy" : "failed";
}

/** Pure parse of Sarvam's end-of-call webhook body into a ConversationResult + the normalised event. */
export function parseSarvamWebhook(raw: string, now = new Date()): { result: ConversationResult; event: InboundEvent } {
  const p = JSON.parse(raw) as Record<string, unknown>;
  const ref = String(p.attempt_id ?? "");
  if (!ref) throw new Error("webhook missing attempt_id");
  const status = statusFromSarvam(p.status);
  const turns: Turn[] = (Array.isArray(p.interaction_transcript) ? p.interaction_transcript as { role?: string; en_text?: string; text?: string }[] : [])
    .map(t => ({ role: (t.role === "user" ? "user" : "agent") as Turn["role"], text: String(t.en_text ?? t.text ?? "").slice(0, 1000), at: now.toISOString() }))
    .filter(t => t.text.trim());
  const dur = typeof p.duration === "number" ? Math.round(p.duration) : 0;
  const result: ConversationResult = { providerRef: ref, status, turns, extracted: {}, usage: { unit: "minute", rawSeconds: dur, connected: status === "completed", providerCostPaise: 0 },
    startedAt: new Date(now.getTime() - dur * 1000).toISOString(), endedAt: now.toISOString() };
  return { result, event: { providerEventId: `${ref}:end`, providerRef: ref, type: "call.ended", payload: p } };
}

export class SarvamAgentsProvider implements VoiceProvider {
  readonly kind = "voice" as const; readonly provider = "sarvam";
  private results = new Map<string, ConversationResult>();
  constructor(private env: SarvamAgentsEnv, private businessNameOf: (tenantId: string) => string = () => "the business") {}
  private f = (u: string, i: RequestInit) => (this.env.fetchImpl ?? fetch)(u, i);

  /** The Sarvam app for an agent's voice; unknown or missing voice ids use the main app. */
  appFor(voiceId?: string): { appId: string; appVersion: number } {
    const v = (this.env.voices ?? []).find(x => x.id === voiceId);
    return { appId: v?.appId ?? this.env.appId, appVersion: v?.appVersion ?? this.env.appVersion };
  }
  async upsertAgent(a: AgentSnapshot) { const app = this.appFor(a.voiceId); return { providerAgentId: `${app.appId}@${app.appVersion}:${a.agentId}` }; } // content travels as variables
  async deleteAgent() {}
  async listVoices(): Promise<VoiceInfo[]> { return (this.env.voices ?? sarvamVoices({})).map(({ id, name, languages }) => ({ id, name, languages })); }

  async start(req: StartRequest) {
    const e = this.env; const app = this.appFor(req.agent.voiceId);
    const url = `https://apps.sarvam.ai/api/outbounds/v1/orgs/${encodeURIComponent(e.orgId)}/workspaces/${encodeURIComponent(e.workspaceId)}/outbounds`;
    const res = await this.f(url, {
      method: "POST", headers: { "X-API-Key": e.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        app_config: { app_id: app.appId, app_version: app.appVersion,
          connection_config: { connection_id: e.connectionId, agent_phone_number: req.fromNumber || e.agentNumber },
          agent_variables: agentVariables(req.agent, req.vars.business_name || this.businessNameOf(req.tenantId), req.vars) },
        user_config: { user_phone_number: req.to },
        webhook_config: { url: `${e.appUrl.replace(/\/$/, "")}/api/webhooks/voice/sarvam?c=${encodeURIComponent(req.conversationId)}&t=${webhookToken(e.webhookSecret, req.conversationId)}`,
          metadata: { conversation_id: req.conversationId, tenant_id: req.tenantId } },
      }),
    }).catch(() => { throw new CallServiceError("Sarvam could not be reached.", "busy"); });
    const data = (await res.json().catch(() => ({}))) as { attempt_id?: string; detail?: unknown; error?: { data?: { details?: string } } };
    if (!res.ok || !data.attempt_id) {
      const why = Array.isArray(data.detail) ? data.detail.map((d: { msg?: string }) => d?.msg).filter(Boolean).join("; ") : (data.error?.data?.details ?? "");
      const msg = `Sarvam did not place the call (${res.status})${why ? `: ${why}` : ""}`;
      if (res.status === 400 || res.status === 422) throw new Error(msg); // about this call's own details (bad number)
      throw new CallServiceError(msg, res.status === 402 || res.status === 403 ? "empty" : res.ok || res.status === 429 || res.status >= 500 ? "busy" : "down");
    }
    return { providerRef: data.attempt_id };
  }

  /** Normalises Sarvam's end-of-call webhook. The caller must verify the per-call token (webhookTokenValid) first. */
  async handleWebhook(_h: Record<string, string>, raw: string): Promise<InboundEvent[]> {
    const { result, event } = parseSarvamWebhook(raw);
    this.results.set(result.providerRef, result);
    return [event];
  }
  async fetchResult(ref: string): Promise<ConversationResult> {
    const r = this.results.get(ref); if (!r) throw new Error("no result received yet for " + ref); return r;
  }
}
