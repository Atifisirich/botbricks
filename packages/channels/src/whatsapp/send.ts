/**
 * Tenant-level WhatsApp sending: resolve the tenant's connection (channels row) and token, honour the do-not-contact list,
 * and send. Needs only a `query` function, so it works with a pg Pool/PoolClient without this package depending on pg.
 *
 * For workflows: `sendWhatsAppTemplate(db, { tenantId, to, templateName, language, variables })`. It does NOT create a
 * conversation row; use `startWhatsAppTemplateConversation` from @botbricks/jobs when replies should flow into the Inbox
 * (that function calls this one).
 */
import { WhatsAppCloudAdapter, whatsappPlatformEnv, type WaConnection, type WhatsAppAdapter, type WhatsAppPlatformEnv } from "./cloud";
import { MockWhatsAppAdapter } from "./mock";
import { NUMBER_RE } from "./rules";

export interface Queryable { query(sql: string, params?: unknown[]): Promise<{ rows: any[]; rowCount?: number | null }> }
export const WHATSAPP_PROVIDERS = ["whatsapp_cloud", "whatsapp_mock"] as const;
export type WhatsAppProviderName = (typeof WHATSAPP_PROVIDERS)[number];

const g = globalThis as unknown as { __bbWaMock?: MockWhatsAppAdapter; __bbWaFetch?: typeof fetch };
/** One in-process mock (its outbox is visible to the dev UI and tests). */
export const mockWhatsApp = (): MockWhatsAppAdapter => g.__bbWaMock ?? (g.__bbWaMock = new MockWhatsAppAdapter());

/** Adapter for a connection's provider. `fetchImpl` lets tests stub the Graph API. */
export function whatsappAdapterFor(provider: string, env: WhatsAppPlatformEnv = whatsappPlatformEnv(), fetchImpl?: typeof fetch): WhatsAppAdapter {
  if (provider === "whatsapp_mock") return mockWhatsApp();
  if (provider === "whatsapp_cloud") return new WhatsAppCloudAdapter(env, fetchImpl ?? g.__bbWaFetch ?? fetch);
  throw new Error(`Unknown WhatsApp provider "${provider}"`);
}

export interface WhatsAppChannelRow { id: string; tenantId: string; provider: WhatsAppProviderName; phoneNumberId: string; wabaId: string; displayNumber: string; agentId: string | null }
const rowOf = (r: any): WhatsAppChannelRow => ({ id: r.id, tenantId: r.tenant_id, provider: r.provider, phoneNumberId: r.config?.phone_number_id ?? "", wabaId: r.config?.waba_id ?? "",
  displayNumber: r.config?.display_number ?? "", agentId: r.config?.agent_id ?? null });

/** The tenant's WhatsApp connection (first one; a tenant normally has one number). channelId picks a specific one. */
export async function getWhatsAppChannel(db: Queryable, tenantId: string, channelId?: string): Promise<WhatsAppChannelRow | null> {
  const r = (await db.query(`select c.id, c.tenant_id, c.provider, c.config from channels c join products p on p.id=c.product_id and p.slug='whatsapp'
    where c.tenant_id=$1 and c.provider = any($2) ${channelId ? "and c.id=$3" : ""} order by c.id limit 1`, channelId ? [tenantId, WHATSAPP_PROVIDERS, channelId] : [tenantId, WHATSAPP_PROVIDERS])).rows[0];
  return r ? rowOf(r) : null;
}
/** Inbound routing: Meta's phone_number_id -> tenant connection. */
export async function channelByPhoneNumberId(db: Queryable, phoneNumberId: string): Promise<WhatsAppChannelRow | null> {
  const r = (await db.query("select id, tenant_id, provider, config from channels where provider = any($1) and config->>'phone_number_id'=$2", [WHATSAPP_PROVIDERS, phoneNumberId])).rows[0];
  return r ? rowOf(r) : null;
}
/** Connection + token: the tenant's saved token (admin-only table) else the platform token from env. */
export async function connectionFor(db: Queryable, ch: WhatsAppChannelRow, env: WhatsAppPlatformEnv = whatsappPlatformEnv()): Promise<WaConnection> {
  if (ch.provider === "whatsapp_mock") return { phoneNumberId: ch.phoneNumberId, wabaId: ch.wabaId, accessToken: "" };
  const own = (await db.query("select access_token from whatsapp_credentials where channel_id=$1 and tenant_id=$2", [ch.id, ch.tenantId])).rows[0]?.access_token as string | undefined;
  return { phoneNumberId: ch.phoneNumberId, wabaId: ch.wabaId, accessToken: own || env.accessToken };
}

export async function isOnDnc(db: Queryable, tenantId: string, phone: string): Promise<boolean> {
  return (await db.query("select 1 from dnc_entries where phone=$2 and (tenant_id=$1 or tenant_id is null) limit 1", [tenantId, phone])).rows.length > 0;
}

export class WhatsAppRuleError extends Error { constructor(m: string, readonly code: "no_channel" | "bad_number" | "dnc" | "no_template" | "template_not_approved" | "variables") { super(m); this.name = "WhatsAppRuleError"; } }

export interface SendTemplateInput { tenantId: string; to: string; templateName: string; language: string; variables?: string[]; channelId?: string }
export interface SendTemplateOutput { messageId: string; channelId: string; provider: string; to: string; body: string }

/**
 * Send an approved template for a tenant. Checks: connected number, E.164 recipient, tenant/global do-not-contact list,
 * template known for this number and APPROVED, variable count. Throws WhatsAppRuleError (our rules) or WhatsAppSendError (Meta).
 */
export async function sendWhatsAppTemplate(db: Queryable, i: SendTemplateInput, o: { env?: WhatsAppPlatformEnv; adapter?: WhatsAppAdapter } = {}): Promise<SendTemplateOutput> {
  const ch = await getWhatsAppChannel(db, i.tenantId, i.channelId);
  if (!ch) throw new WhatsAppRuleError("No WhatsApp number is connected for this business.", "no_channel");
  const to = i.to.trim();
  if (!NUMBER_RE.test(to)) throw new WhatsAppRuleError("The recipient must be a phone number in E.164 format, e.g. +919876543210.", "bad_number");
  if (await isOnDnc(db, i.tenantId, to)) throw new WhatsAppRuleError("This number is on the do-not-contact list.", "dnc");
  const t = (await db.query("select status, body, variable_count from whatsapp_templates where channel_id=$1 and tenant_id=$2 and name=$3 and language=$4", [ch.id, i.tenantId, i.templateName, i.language])).rows[0];
  if (!t) throw new WhatsAppRuleError(`Template "${i.templateName}" (${i.language}) is not in this number's template list. Sync or add it first.`, "no_template");
  if (String(t.status).toUpperCase() !== "APPROVED") throw new WhatsAppRuleError(`Template "${i.templateName}" is ${String(t.status).toLowerCase()}, not approved by WhatsApp yet.`, "template_not_approved");
  const vars = (i.variables ?? []).map(String);
  if (vars.length < Number(t.variable_count)) throw new WhatsAppRuleError(`Template "${i.templateName}" needs ${t.variable_count} values; got ${vars.length}.`, "variables");
  const adapter = o.adapter ?? whatsappAdapterFor(ch.provider, o.env);
  const conn = await connectionFor(db, ch, o.env);
  const r = await adapter.sendTemplate(conn, to, i.templateName, i.language, vars.slice(0, Number(t.variable_count)));
  const body = String(t.body).replace(/\{\{\s*(\d+)\s*\}\}/g, (_: string, n: string) => vars[Number(n) - 1] ?? "");
  return { messageId: r.messageId, channelId: ch.id, provider: ch.provider, to, body };
}
