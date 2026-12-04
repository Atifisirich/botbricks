/**
 * Meta WhatsApp Cloud API adapter (provider "whatsapp_cloud").
 *
 * - Webhook verification: GET ?hub.mode=subscribe&hub.verify_token=…&hub.challenge=… (verifyChallenge) and
 *   POST bodies signed with the Meta app secret in `X-Hub-Signature-256: sha256=<hex HMAC-SHA256(rawBody)>` (verifySignature).
 * - Sending: POST https://graph.facebook.com/{version}/{phone_number_id}/messages with a text body (only inside the 24-hour
 *   customer-service window) or an approved template (any time).
 * - Templates: GET /{waba_id}/message_templates.
 *
 * One Meta app serves every tenant: WHATSAPP_APP_SECRET and WHATSAPP_VERIFY_TOKEN are platform env vars. The access token is the
 * platform system-user token (WHATSAPP_ACCESS_TOKEN) unless the tenant saved their own (whatsapp_credentials, admin-only).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { ChannelAdapter, ConversationResult, InboundEvent, StartRequest, Turn } from "../types";

export const WHATSAPP_SIGNATURE_HEADER = "x-hub-signature-256";
export const DEFAULT_GRAPH_VERSION = "v21.0";
/** Meta's customer-service window: free-form replies are allowed for 24 hours after the user's last message. */
export const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface WhatsAppPlatformEnv {
  appSecret: string; verifyToken: string; accessToken: string; graphVersion: string; graphBase: string;
}
/** Platform settings from env. Any of them may be empty (mock mode); callers check what they need. */
export function whatsappPlatformEnv(e: Record<string, string | undefined> = process.env): WhatsAppPlatformEnv {
  return {
    appSecret: e.WHATSAPP_APP_SECRET || "", verifyToken: e.WHATSAPP_VERIFY_TOKEN || "", accessToken: e.WHATSAPP_ACCESS_TOKEN || "",
    graphVersion: e.WHATSAPP_GRAPH_VERSION || DEFAULT_GRAPH_VERSION, graphBase: (e.WHATSAPP_GRAPH_BASE || "https://graph.facebook.com").replace(/\/$/, ""),
  };
}
/** WHATSAPP_ENABLED=on (or 1/true) turns the product on before the products row is flipped to launched. */
export const whatsappEnvEnabled = (e: Record<string, string | undefined> = process.env) => /^(on|1|true|yes)$/i.test((e.WHATSAPP_ENABLED || "").trim());

const safeEq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const header = (h: Record<string, string | string[] | undefined>, name: string) => {
  for (const [k, v] of Object.entries(h)) if (k.toLowerCase() === name) return Array.isArray(v) ? v[0] : v;
  return undefined;
};

/** `X-Hub-Signature-256` check over the exact raw body. Never true without a secret. */
export function verifySignature(appSecret: string, headers: Record<string, string | string[] | undefined>, rawBody: string): boolean {
  const sig = header(headers, WHATSAPP_SIGNATURE_HEADER);
  if (!appSecret || !sig || !sig.startsWith("sha256=")) return false;
  return safeEq(sig.slice(7), createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex"));
}
export const signBody = (appSecret: string, rawBody: string) => "sha256=" + createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");

/** GET verification handshake. Returns the challenge to echo back, or null (respond 403). */
export function verifyChallenge(verifyToken: string, q: URLSearchParams): string | null {
  if (!verifyToken || q.get("hub.mode") !== "subscribe") return null;
  const t = q.get("hub.verify_token") ?? "", c = q.get("hub.challenge");
  return c && safeEq(t, verifyToken) ? c : null;
}

// ---------- webhook parsing ----------

export interface WaInboundMessage {
  kind: "message"; wamid: string; phoneNumberId: string; displayNumber?: string; from: string; profileName?: string;
  type: string; text: string; at: string;
}
export interface WaStatusUpdate {
  kind: "status"; wamid: string; phoneNumberId: string; status: "sent" | "delivered" | "read" | "failed" | string; recipient: string; at: string;
  error?: string;
}
export type WaEvent = WaInboundMessage | WaStatusUpdate;

/** Meta sends numbers without "+". Normalise to E.164. */
export const toE164 = (n: string) => { const d = String(n ?? "").replace(/[^\d]/g, ""); return /^[1-9]\d{6,14}$/.test(d) ? `+${d}` : null; };
const tsIso = (t: unknown) => { const n = Number(t); return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : new Date().toISOString(); };

/** Human-readable text for any inbound message type (we only converse in text; media becomes a placeholder). */
function messageText(m: Record<string, any>): string {
  switch (m.type) {
    case "text": return String(m.text?.body ?? "");
    case "button": return String(m.button?.text ?? m.button?.payload ?? "");
    case "interactive": return String(m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? "");
    case "location": return `[location ${m.location?.latitude ?? ""},${m.location?.longitude ?? ""}]`;
    case "reaction": return `[reaction ${m.reaction?.emoji ?? ""}]`;
    default: return `[${m.type ?? "unsupported"}${m[m.type]?.caption ? `: ${m[m.type].caption}` : ""}]`;
  }
}

/** Pure parse of a Cloud API webhook body (object "whatsapp_business_account") into messages and status updates. */
export function parseWebhook(raw: string): WaEvent[] {
  const body = JSON.parse(raw) as { object?: string; entry?: { changes?: { field?: string; value?: Record<string, any> }[] }[] };
  if (body.object !== "whatsapp_business_account") return [];
  const out: WaEvent[] = [];
  for (const entry of body.entry ?? []) for (const ch of entry.changes ?? []) {
    if (ch.field !== "messages" || !ch.value) continue;
    const v = ch.value, phoneNumberId = String(v.metadata?.phone_number_id ?? ""), displayNumber = v.metadata?.display_phone_number;
    if (!phoneNumberId) continue;
    const names = new Map<string, string>((v.contacts ?? []).map((c: any) => [String(c.wa_id), String(c.profile?.name ?? "")]));
    for (const m of v.messages ?? []) {
      const from = toE164(m.from); if (!from || !m.id) continue;
      out.push({ kind: "message", wamid: String(m.id), phoneNumberId, displayNumber, from, profileName: names.get(String(m.from)) || undefined,
        type: String(m.type ?? "unknown"), text: messageText(m).slice(0, 4096), at: tsIso(m.timestamp) });
    }
    for (const s of v.statuses ?? []) {
      const to = toE164(s.recipient_id); if (!to || !s.id) continue;
      const err = Array.isArray(s.errors) && s.errors[0] ? `${s.errors[0].code ?? ""} ${s.errors[0].title ?? s.errors[0].message ?? ""}`.trim() : undefined;
      out.push({ kind: "status", wamid: String(s.id), phoneNumberId, status: String(s.status ?? ""), recipient: to, at: tsIso(s.timestamp), ...(err ? { error: err } : {}) });
    }
  }
  return out;
}

// ---------- sending ----------

/** Where to send from: the tenant's connection (channels row) plus the token to use. */
export interface WaConnection { phoneNumberId: string; wabaId?: string; accessToken: string }
export interface WaTemplateInfo { name: string; language: string; status: string; category?: string; body: string; variableCount: number }
export interface SendResult { messageId: string }

/** Thrown when Meta refuses a send. `retryable` = rate limit / server error; otherwise fix the request. */
export class WhatsAppSendError extends Error {
  constructor(message: string, readonly status: number, readonly code?: number, readonly retryable = false) { super(message); this.name = "WhatsAppSendError"; }
}

export function textPayload(to: string, body: string) {
  return { messaging_product: "whatsapp", recipient_type: "individual", to: to.replace(/^\+/, ""), type: "text", text: { preview_url: false, body: body.slice(0, 4096) } };
}
export function templatePayload(to: string, name: string, language: string, variables: string[] = []) {
  const template: Record<string, unknown> = { name, language: { code: language } };
  if (variables.length) template.components = [{ type: "body", parameters: variables.map(v => ({ type: "text", text: String(v).slice(0, 1024) || "-" })) }];
  return { messaging_product: "whatsapp", recipient_type: "individual", to: to.replace(/^\+/, ""), type: "template", template };
}
/** Number of {{n}} placeholders in a template body. */
export const countVariables = (body: string) => { let max = 0; for (const m of body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)) max = Math.max(max, Number(m[1])); return max; };
/** Preview a template with its variables filled in (what the recipient sees). */
export const renderTemplate = (body: string, vars: string[]) => body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n: string) => vars[Number(n) - 1] ?? `{{${n}}}`);

/** Everything the conversation engine needs from a WhatsApp provider. */
export interface WhatsAppAdapter extends ChannelAdapter {
  readonly kind: "whatsapp";
  sendText(conn: WaConnection, to: string, body: string): Promise<SendResult>;
  sendTemplate(conn: WaConnection, to: string, name: string, language: string, variables?: string[]): Promise<SendResult>;
  listTemplates(conn: WaConnection): Promise<WaTemplateInfo[]>;
  /** Verify + parse a webhook POST. Throws on a bad signature. */
  parse(headers: Record<string, string | string[] | undefined>, rawBody: string): WaEvent[];
}

export class WhatsAppCloudAdapter implements WhatsAppAdapter {
  readonly kind = "whatsapp" as const; readonly provider: string = "whatsapp_cloud";
  private seen = new Map<string, Turn[]>();
  constructor(private env: WhatsAppPlatformEnv, private fetchImpl: typeof fetch = fetch, private defaultConn?: WaConnection) {}
  private url(path: string) { return `${this.env.graphBase}/${this.env.graphVersion}/${path}`; }

  private async post(conn: WaConnection, payload: unknown): Promise<SendResult> {
    if (!conn.accessToken) throw new WhatsAppSendError("No WhatsApp access token is configured (WHATSAPP_ACCESS_TOKEN or the number's saved token).", 0);
    const res = await this.fetchImpl(this.url(`${encodeURIComponent(conn.phoneNumberId)}/messages`), {
      method: "POST", headers: { authorization: `Bearer ${conn.accessToken}`, "content-type": "application/json" }, body: JSON.stringify(payload),
    }).catch(() => { throw new WhatsAppSendError("WhatsApp could not be reached.", 0, undefined, true); });
    const data = (await res.json().catch(() => ({}))) as { messages?: { id?: string }[]; error?: { message?: string; code?: number; error_data?: { details?: string } } };
    const id = data.messages?.[0]?.id;
    if (!res.ok || !id) {
      const e = data.error;
      throw new WhatsAppSendError(`WhatsApp refused the message (${res.status})${e?.message ? `: ${e.message}` : ""}${e?.error_data?.details ? ` (${e.error_data.details})` : ""}`,
        res.status, e?.code, res.status === 429 || res.status >= 500 || e?.code === 130429 || e?.code === 131056);
    }
    return { messageId: id };
  }
  sendText(conn: WaConnection, to: string, body: string) { return this.post(conn, textPayload(to, body)); }
  sendTemplate(conn: WaConnection, to: string, name: string, language: string, variables: string[] = []) { return this.post(conn, templatePayload(to, name, language, variables)); }

  async listTemplates(conn: WaConnection): Promise<WaTemplateInfo[]> {
    if (!conn.wabaId) throw new WhatsAppSendError("The WhatsApp Business Account id is missing for this number.", 0);
    if (!conn.accessToken) throw new WhatsAppSendError("No WhatsApp access token is configured.", 0);
    const out: WaTemplateInfo[] = [];
    let next: string | null = this.url(`${encodeURIComponent(conn.wabaId)}/message_templates?fields=name,language,status,category,components&limit=100`);
    for (let page = 0; next && page < 20; page++) {
      const res: Response = await this.fetchImpl(next, { headers: { authorization: `Bearer ${conn.accessToken}` } });
      const data = (await res.json().catch(() => ({}))) as { data?: any[]; paging?: { next?: string }; error?: { message?: string } };
      if (!res.ok) throw new WhatsAppSendError(`Could not list templates (${res.status})${data.error?.message ? `: ${data.error.message}` : ""}`, res.status);
      for (const t of data.data ?? []) {
        const body = String((t.components ?? []).find((c: any) => c.type === "BODY")?.text ?? "");
        out.push({ name: String(t.name), language: String(t.language), status: String(t.status ?? "PENDING"), category: t.category, body, variableCount: countVariables(body) });
      }
      next = data.paging?.next ?? null;
    }
    return out;
  }

  parse(headers: Record<string, string | string[] | undefined>, rawBody: string): WaEvent[] {
    if (!verifySignature(this.env.appSecret, headers, rawBody)) throw new Error("invalid webhook signature");
    return parseWebhook(rawBody);
  }

  // ---- ChannelAdapter contract ----
  /** Business-initiated start = an approved template. vars: template (required), language (default "en"), v1..vN body variables. */
  async start(req: StartRequest) {
    const conn = this.defaultConn; if (!conn) throw new Error("WhatsAppCloudAdapter.start needs a default connection");
    const name = req.vars.template; if (!name) throw new Error("vars.template is required to start a WhatsApp conversation");
    const vars = Object.keys(req.vars).filter(k => /^v\d+$/.test(k)).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))).map(k => req.vars[k]!);
    const r = await this.sendTemplate(conn, req.to, name, req.vars.language || "en", vars);
    this.seen.set(req.to, [{ role: "agent", text: `[template ${name}]`, at: new Date().toISOString() }]);
    return { providerRef: r.messageId };
  }
  async handleWebhook(headers: Record<string, string>, rawBody: string): Promise<InboundEvent[]> {
    return this.parse(headers, rawBody).map(e => {
      if (e.kind === "message") { const t = this.seen.get(e.from) ?? []; t.push({ role: "user", text: e.text, at: e.at }); this.seen.set(e.from, t); }
      return { providerEventId: e.kind === "message" ? e.wamid : `${e.wamid}:${e.status}`, providerRef: e.kind === "message" ? e.from : e.recipient, type: e.kind === "message" ? "message" : `status.${e.status}`, payload: e };
    });
  }
  /** Messages this adapter instance has seen for a contact. The durable record is conversation_events (see @botbricks/jobs whatsapp engine). */
  async fetchResult(providerRef: string): Promise<ConversationResult> {
    const turns = this.seen.get(providerRef) ?? []; const now = new Date().toISOString();
    return { providerRef, status: "completed", turns, extracted: {}, usage: { unit: "conversation", rawSeconds: 0, connected: true, providerCostPaise: 0 }, startedAt: turns[0]?.at ?? now, endedAt: now };
  }
}
