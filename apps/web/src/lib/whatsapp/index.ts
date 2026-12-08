/**
 * WhatsApp Agents: server-side services for the app (Settings -> Integrations, Inbox, templates, campaigns, agent toggle).
 * Tenant scope always comes from Ctx (the session). Everything is hidden unless whatsappAvailable() (product on + entitlement).
 */
import {
  MOCK_TEMPLATES, WHATSAPP_PROVIDERS, connectionFor, getWhatsAppChannel, mockInboundBody, mockWhatsApp, parseWebhook, whatsappAdapterFor, countVariables,
  activateSignupNumber, exchangeSignupCode, fetchSignupNumber, signupPin, whatsappPlatformEnv, whatsappSignupConfig, type WhatsAppChannelRow,
} from "@botbricks/channels";
import { isWithinWindow, canPlaceCall, toE164IN } from "@botbricks/core";
import {
  agentReadyForWhatsApp, closeWhatsAppConversation, conversationMessages, handBackConversation, processWhatsAppEvents, sendHumanReply, startWhatsAppTemplateConversation, takeOverConversation,
  threadOfConversation, whatsappAvailable, whatsappEntitled, whatsappProductOn, withinServiceWindow, type ThreadMessage,
} from "@botbricks/jobs";
import { UserError, assertAdmin, assertWrite, audit, isUuid, tx, type Ctx, type Db, type Q } from "../campaigns/common";
import { branchAllowed, branchCond, type BranchIds } from "../auth/branch";

export { whatsappAvailable, whatsappProductOn, whatsappEntitled };
const pid = async (db: Q) => (await db.query("select id from products where slug='whatsapp'")).rows[0]?.id as string;

/** Page guard: throws a friendly error when WhatsApp is not available to this tenant (pages render a notice instead). */
export async function requireWhatsApp(db: Db, ctx: Ctx): Promise<void> {
  if (!(await whatsappAvailable(db, ctx.tenantId))) throw new UserError("WhatsApp Agents is not switched on for your account yet.");
}
/** Unknown Meta / mock errors become plain-English user errors; our own rule errors keep their message. */
function friendly(e: unknown): never {
  const n = (e as Error)?.name;
  if (n === "WhatsAppRuleError" || n === "WhatsAppSendError" || n === "UserError") throw new UserError((e as Error).message);
  throw e;
}

/* ---------------------------------------------------------------- connection (channels row) */

export interface ConnectionView extends WhatsAppChannelRow { agentName: string | null; hasOwnToken: boolean; tokenHint: string | null; platformTokenSet: boolean; webhookUrl: string; verifyTokenSet: boolean; appSecretSet: boolean; viaMeta: boolean }
export async function getConnection(db: Db, tenantId: string): Promise<ConnectionView | null> {
  const ch = await getWhatsAppChannel(db, tenantId);
  if (!ch) return null;
  const [agent, cred] = await Promise.all([
    ch.agentId ? db.query("select name from agents where id=$1 and tenant_id=$2", [ch.agentId, tenantId]).then(r => r.rows[0]?.name as string | undefined) : Promise.resolve(undefined),
    db.query("select '…'||right(access_token,4) as hint from whatsapp_credentials where channel_id=$1 and tenant_id=$2", [ch.id, tenantId]).then(r => r.rows[0]?.hint as string | undefined)]);
  const viaMeta = (await db.query("select config->>'via' as via from channels where id=$1 and tenant_id=$2", [ch.id, tenantId])).rows[0]?.via === "embedded_signup";
  return { ...ch, viaMeta, agentName: agent ?? null, hasOwnToken: !!cred, tokenHint: cred ?? null, platformTokenSet: !!process.env.WHATSAPP_ACCESS_TOKEN,
    webhookUrl: `${(process.env.APP_BASE_URL || "").replace(/\/$/, "")}/api/webhooks/whatsapp`, verifyTokenSet: !!process.env.WHATSAPP_VERIFY_TOKEN, appSecretSet: !!process.env.WHATSAPP_APP_SECRET };
}

export interface ConnectInput { provider: string; phoneNumberId: string; wabaId: string; displayNumber: string; agentId: string; accessToken?: string; via?: "embedded_signup" }
/** Create or update the tenant's WhatsApp number. Tenant admin only. The optional token goes to the admin-only credentials table. */
export async function saveConnection(db: Db, ctx: Ctx, i: ConnectInput): Promise<string> {
  assertAdmin(ctx); assertWrite(ctx);
  await requireWhatsApp(db, ctx);
  if (!(WHATSAPP_PROVIDERS as readonly string[]).includes(i.provider)) throw new UserError("Choose a provider.");
  if (i.provider === "whatsapp_mock" && process.env.NODE_ENV === "production" && !process.env.WHATSAPP_ALLOW_MOCK) throw new UserError("The test provider is not available in production.");
  const phoneNumberId = i.phoneNumberId.trim(), wabaId = i.wabaId.trim(), display = i.displayNumber.replace(/[\s-]/g, "");
  if (!/^\d{5,30}$/.test(phoneNumberId) && !(i.provider === "whatsapp_mock" && /^[\w-]{3,40}$/.test(phoneNumberId))) throw new UserError("Phone number ID is the long number shown in Meta's WhatsApp Manager (API setup), digits only.");
  if (i.provider === "whatsapp_cloud" && !/^\d{5,30}$/.test(wabaId)) throw new UserError("WhatsApp Business Account ID must be digits only.");
  if (!/^\+[1-9]\d{6,14}$/.test(display)) throw new UserError("Display number must be in international format, e.g. +919876543210.");
  if (!isUuid(i.agentId) || !(await db.query("select 1 from agents where id=$1 and tenant_id=$2 and status <> 'archived'", [i.agentId, ctx.tenantId])).rows.length) throw new UserError("Choose the agent that answers this number.");
  const token = (i.accessToken ?? "").trim();
  if (token && (token.length < 20 || token.length > 1024 || /\s/.test(token))) throw new UserError("That access token does not look right. Paste the whole token, without spaces.");
  const productId = await pid(db);
  const config = { phone_number_id: phoneNumberId, waba_id: wabaId, display_number: display, agent_id: i.agentId, ...(i.via ? { via: i.via } : {}) };
  try {
    return await tx(db, async c => {
      const existing = (await c.query("select id from channels where tenant_id=$1 and product_id=$2 and provider = any($3) order by id limit 1", [ctx.tenantId, productId, WHATSAPP_PROVIDERS])).rows[0]?.id as string | undefined;
      const id = existing
        ? (await c.query("update channels set provider=$3, config=$4 where id=$1 and tenant_id=$2 returning id", [existing, ctx.tenantId, i.provider, JSON.stringify(config)])).rows[0].id as string
        : (await c.query("insert into channels(tenant_id,product_id,provider,config) values ($1,$2,$3,$4) returning id", [ctx.tenantId, productId, i.provider, JSON.stringify(config)])).rows[0].id as string;
      if (token) await c.query(`insert into whatsapp_credentials(channel_id,tenant_id,access_token,updated_by) values ($1,$2,$3,$4)
        on conflict (channel_id) do update set access_token=excluded.access_token, updated_by=excluded.updated_by, updated_at=now()`, [id, ctx.tenantId, token, ctx.userId]);
      // The answering agent must be switched on for WhatsApp.
      await c.query("insert into whatsapp_agents(agent_id,tenant_id,enabled,updated_by) values ($1,$2,true,$3) on conflict (agent_id) do update set enabled=true, updated_by=excluded.updated_by, updated_at=now()", [i.agentId, ctx.tenantId, ctx.userId]);
      await audit(c, ctx, existing ? "whatsapp.connection.update" : "whatsapp.connection.create", "channel", id, { provider: i.provider, phoneNumberId, displayNumber: display, agentId: i.agentId, tokenChanged: !!token });
      return id;
    });
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new UserError("That WhatsApp number is already connected to another business on BotBricks.");
    throw e;
  }
}
export interface SignupInput { code: string; wabaId: string; phoneNumberId: string; agentId: string }
/**
 * The "Connect WhatsApp" button (Meta Embedded Signup): exchange the popup's code for the client's own token, check the number,
 * switch on webhooks, register it, then save it like a hand-entered connection. The token never reaches the browser.
 */
export async function connectBySignup(db: Db, ctx: Ctx, i: SignupInput, fetchImpl?: typeof fetch): Promise<{ displayNumber: string; templates: number | null }> {
  assertAdmin(ctx); assertWrite(ctx);
  await requireWhatsApp(db, ctx);
  const cfg = whatsappSignupConfig();
  if (!cfg) throw new UserError("Connecting through Meta is not set up yet. Ask BotBricks support.");
  const code = String(i.code ?? ""), wabaId = String(i.wabaId ?? ""), phoneNumberId = String(i.phoneNumberId ?? "");
  if (!code || code.length > 2048 || !/^\d{5,30}$/.test(wabaId) || !/^\d{5,30}$/.test(phoneNumberId)) throw new UserError("Meta did not send the account details. Please connect again.");
  // Everything we can refuse, we refuse before changing anything at Meta.
  if (!isUuid(i.agentId) || !(await db.query("select 1 from agents where id=$1 and tenant_id=$2 and status <> 'archived'", [i.agentId, ctx.tenantId])).rows.length) throw new UserError("Choose the agent that answers this number.");
  if ((await db.query("select 1 from channels where tenant_id<>$1 and provider = any($2) and config->>'phone_number_id'=$3", [ctx.tenantId, WHATSAPP_PROVIDERS, phoneNumberId])).rows.length) throw new UserError("That WhatsApp number is already connected to another business on BotBricks.");
  const env = whatsappPlatformEnv();
  let displayNumber = "", accessToken = "";
  try {
    accessToken = await exchangeSignupCode(code, cfg, env, fetchImpl);
    const conn = { phoneNumberId, wabaId, accessToken };
    displayNumber = (await fetchSignupNumber(conn, env, fetchImpl)).displayNumber;
    await activateSignupNumber(conn, signupPin(cfg.appSecret, phoneNumberId), env, fetchImpl);
  } catch (e) { friendly(e); }
  await saveConnection(db, ctx, { provider: "whatsapp_cloud", phoneNumberId, wabaId, displayNumber, agentId: i.agentId, accessToken, via: "embedded_signup" });
  // Templates are a convenience here: the number is connected even if this fails.
  const templates = await syncTemplates(db, ctx).catch(e => { console.error("template sync after signup failed", (e as Error).message); return null; });
  return { displayNumber, templates };
}
export async function removeSavedToken(db: Db, ctx: Ctx): Promise<void> {
  assertAdmin(ctx);
  const ch = await getWhatsAppChannel(db, ctx.tenantId); if (!ch) throw new UserError("No WhatsApp number is connected.");
  await db.query("delete from whatsapp_credentials where channel_id=$1 and tenant_id=$2", [ch.id, ctx.tenantId]);
  await audit(db, ctx, "whatsapp.token.remove", "channel", ch.id);
}
export async function disconnect(db: Db, ctx: Ctx): Promise<void> {
  assertAdmin(ctx);
  const ch = await getWhatsAppChannel(db, ctx.tenantId); if (!ch) throw new UserError("No WhatsApp number is connected.");
  if ((await db.query("select 1 from campaigns where tenant_id=$1 and channel='whatsapp' and status='running' limit 1", [ctx.tenantId])).rows.length) throw new UserError("Pause or stop running WhatsApp campaigns first.");
  // Conversations keep their history; the number stops answering. Templates and threads go with the channel row.
  await db.query("update channels set provider='whatsapp_disconnected', config=config - 'phone_number_id' || jsonb_build_object('disconnected_phone_number_id', config->>'phone_number_id') where id=$1 and tenant_id=$2", [ch.id, ctx.tenantId]);
  await db.query("delete from whatsapp_credentials where channel_id=$1 and tenant_id=$2", [ch.id, ctx.tenantId]);
  await audit(db, ctx, "whatsapp.connection.disconnect", "channel", ch.id);
}

/** Test message from Settings: an approved template (works any time) or plain text (only if the number wrote to us in the last 24 h). */
export async function sendTestMessage(db: Db, ctx: Ctx, toRaw: string, templateKey: string): Promise<string> {
  assertAdmin(ctx);
  await requireWhatsApp(db, ctx);
  const to = toE164IN(toRaw) ?? (/^\+[1-9]\d{6,14}$/.test(toRaw.trim()) ? toRaw.trim() : null);
  if (!to) throw new UserError("Enter the phone number in international format, e.g. +919876543210.");
  const [name, language] = templateKey.split("|");
  if (!name || !language) throw new UserError("Choose an approved template. WhatsApp only allows templates for the first message to a number.");
  const t = (await db.query("select variable_count from whatsapp_templates where tenant_id=$1 and name=$2 and language=$3", [ctx.tenantId, name, language])).rows[0];
  const vars = Array.from({ length: Number(t?.variable_count ?? 0) }, (_, i) => `Test ${i + 1}`);
  try {
    const r = await startWhatsAppTemplateConversation(db, { tenantId: ctx.tenantId, to, templateName: name, language, variables: vars });
    await audit(db, ctx, "whatsapp.test_message", "conversation", r.conversationId, { to, template: name });
    return r.conversationId;
  } catch (e) { friendly(e); }
}

/** Dev / mock only: pretend a person sent us a message (runs the real webhook pipeline). */
export async function simulateInbound(db: Db, ctx: Ctx, fromRaw: string, text: string): Promise<void> {
  assertWrite(ctx);
  await requireWhatsApp(db, ctx);
  const ch = await getWhatsAppChannel(db, ctx.tenantId);
  if (!ch || ch.provider !== "whatsapp_mock") throw new UserError("Simulated messages only work with the test (mock) provider.");
  const from = toE164IN(fromRaw) ?? (/^\+[1-9]\d{6,14}$/.test(fromRaw.trim()) ? fromRaw.trim() : null);
  if (!from) throw new UserError("Enter the sender's number in international format, e.g. +919876543210.");
  if (!text.trim()) throw new UserError("Type the message the contact sends.");
  const raw = mockInboundBody({ phoneNumberId: ch.phoneNumberId, from, text: text.trim().slice(0, 4096), name: "Test contact" });
  const m = mockWhatsApp();
  await processWhatsAppEvents(db, m.parse(m.sign(raw), raw), { log: o => console.log(JSON.stringify(o)) });
}
export const mockOutbox = () => mockWhatsApp().outbox;
export { parseWebhook };

/* ---------------------------------------------------------------- templates */

export interface TemplateRow { id: string; name: string; language: string; category: string | null; status: string; body: string; variable_count: number; source: string; synced_at: Date | null }
export async function listTemplates(db: Q, tenantId: string): Promise<TemplateRow[]> {
  return (await db.query(`select t.id, t.name, t.language, t.category, t.status, t.body, t.variable_count, t.source, t.synced_at from whatsapp_templates t
    join channels c on c.id=t.channel_id and c.provider = any($2) where t.tenant_id=$1 order by t.name, t.language`, [tenantId, WHATSAPP_PROVIDERS])).rows;
}
/** Pull the template list from Meta (or the mock list) and upsert; templates removed at Meta are marked DELETED, never dropped (campaigns reference them). */
export async function syncTemplates(db: Db, ctx: Ctx): Promise<number> {
  assertWrite(ctx);
  await requireWhatsApp(db, ctx);
  const ch = await getWhatsAppChannel(db, ctx.tenantId); if (!ch) throw new UserError("Connect a WhatsApp number first.");
  let list;
  try { list = await whatsappAdapterFor(ch.provider).listTemplates(await connectionFor(db, ch)); } catch (e) { friendly(e); }
  await tx(db, async c => {
    for (const t of list) {
      if (!/^[a-z0-9_]{1,512}$/.test(t.name) || !/^[a-z]{2,3}(_[A-Z]{2})?$/.test(t.language)) continue;
      await c.query(`insert into whatsapp_templates(tenant_id,channel_id,name,language,category,status,body,variable_count,source,synced_at) values ($1,$2,$3,$4,$5,$6,$7,$8,'synced',now())
        on conflict (channel_id,name,language) do update set category=excluded.category, status=excluded.status, body=excluded.body, variable_count=excluded.variable_count, source='synced', synced_at=now()`,
        [ctx.tenantId, ch.id, t.name, t.language, t.category ?? null, t.status.toUpperCase(), t.body.slice(0, 4096), Math.min(20, t.variableCount)]);
    }
    const keep = list.map(t => `${t.name}|${t.language}`);
    await c.query("update whatsapp_templates set status='DELETED' where channel_id=$1 and tenant_id=$2 and source='synced' and not (name||'|'||language = any($3))", [ch.id, ctx.tenantId, keep]);
    await audit(c, ctx, "whatsapp.templates.sync", "channel", ch.id, { count: list.length });
  });
  return list.length;
}
/** Manual entry (when the API is not reachable yet). Only mark APPROVED what Meta has actually approved. */
export async function addTemplate(db: Db, ctx: Ctx, i: { name: string; language: string; category: string; status: string; body: string }): Promise<void> {
  assertWrite(ctx);
  await requireWhatsApp(db, ctx);
  const ch = await getWhatsAppChannel(db, ctx.tenantId); if (!ch) throw new UserError("Connect a WhatsApp number first.");
  const name = i.name.trim(), language = i.language.trim(), body = i.body.trim();
  if (!/^[a-z0-9_]{1,512}$/.test(name)) throw new UserError("Template name: lowercase letters, digits and underscores only, exactly as in WhatsApp Manager.");
  if (!/^[a-z]{2,3}(_[A-Z]{2})?$/.test(language)) throw new UserError("Language code like en, en_US, hi or te.");
  if (!body || body.length > 1024) throw new UserError("Paste the template body (up to 1024 characters).");
  const status = ["APPROVED", "PENDING", "REJECTED", "PAUSED"].includes(i.status) ? i.status : "PENDING";
  await db.query(`insert into whatsapp_templates(tenant_id,channel_id,name,language,category,status,body,variable_count,source) values ($1,$2,$3,$4,$5,$6,$7,$8,'manual')
    on conflict (channel_id,name,language) do update set category=excluded.category, status=excluded.status, body=excluded.body, variable_count=excluded.variable_count`,
    [ctx.tenantId, ch.id, name, language, ["UTILITY", "MARKETING", "AUTHENTICATION"].includes(i.category) ? i.category : null, status, body, Math.min(20, countVariables(body))]);
  await audit(db, ctx, "whatsapp.template.save", "channel", ch.id, { name, language, status });
}
export async function deleteTemplate(db: Db, ctx: Ctx, id: string): Promise<void> {
  assertWrite(ctx);
  if (!isUuid(id)) throw new UserError("That template was not found.");
  if ((await db.query("select 1 from whatsapp_campaigns where template_id=$1 and tenant_id=$2 limit 1", [id, ctx.tenantId])).rows.length) throw new UserError("A campaign uses this template, so it cannot be deleted.");
  const r = await db.query("delete from whatsapp_templates where id=$1 and tenant_id=$2", [id, ctx.tenantId]);
  if (!r.rowCount) throw new UserError("That template was not found.");
  await audit(db, ctx, "whatsapp.template.delete", "whatsapp_template", id);
}
export const MOCK_TEMPLATE_NAMES = MOCK_TEMPLATES.map(t => t.name);

/* ---------------------------------------------------------------- agents on WhatsApp */

export interface WaAgentRow { id: string; name: string; status: string; enabled: boolean; branch_id: string | null }
export async function listWhatsAppAgents(db: Q, tenantId: string, branchIds?: BranchIds): Promise<WaAgentRow[]> {
  const p: unknown[] = [tenantId]; const bc = branchCond(branchIds, "a.branch_id", p);
  return (await db.query(`select a.id, a.name, a.status, a.branch_id, coalesce(w.enabled,false) as enabled from agents a left join whatsapp_agents w on w.agent_id=a.id and w.tenant_id=a.tenant_id
    where a.tenant_id=$1 and a.status <> 'archived' and ${bc} order by a.name`, p)).rows;
}
export async function isAgentEnabled(db: Q, tenantId: string, agentId: string): Promise<boolean> {
  return !!(await db.query("select enabled from whatsapp_agents where agent_id=$1 and tenant_id=$2", [agentId, tenantId])).rows[0]?.enabled;
}
export async function setAgentEnabled(db: Db, ctx: Ctx, agentId: string, enabled: boolean): Promise<void> {
  assertWrite(ctx);
  await requireWhatsApp(db, ctx);
  const a = isUuid(agentId) ? (await db.query("select branch_id from agents where id=$1 and tenant_id=$2 and status <> 'archived'", [agentId, ctx.tenantId])).rows[0] : null;
  if (!a || !branchAllowed(ctx.branchIds, a.branch_id)) throw new UserError("That agent was not found.");
  if (!enabled) {
    const ch = await getWhatsAppChannel(db, ctx.tenantId);
    if (ch?.agentId === agentId) throw new UserError("This agent answers your WhatsApp number. Choose another agent for the number first (Settings → Integrations).");
  }
  await db.query(`insert into whatsapp_agents(agent_id,tenant_id,enabled,updated_by) values ($1,$2,$3,$4)
    on conflict (agent_id) do update set enabled=excluded.enabled, updated_by=excluded.updated_by, updated_at=now()`, [agentId, ctx.tenantId, enabled, ctx.userId]);
  await audit(db, ctx, enabled ? "whatsapp.agent.enable" : "whatsapp.agent.disable", "agent", agentId);
}

/* ---------------------------------------------------------------- inbox */

export interface InboxRow { id: string; contact_phone: string; contact_name: string | null; status: string; outcome: string | null; started_at: Date; last_at: Date; last_text: string | null; last_author: string | null; handover: string; open: boolean; agent_name: string; campaign_name: string | null }
const convBranch = "coalesce(v.branch_id, a.branch_id)";
export async function listInbox(db: Q, tenantId: string, branchIds: BranchIds, f: { filter?: string; q?: string; limit?: number } = {}): Promise<InboxRow[]> {
  const p: unknown[] = [tenantId]; const bc = branchCond(branchIds, convBranch, p);
  const where: string[] = [];
  if (f.filter === "open") where.push("v.processed_at is null");
  if (f.filter === "human") where.push("t.handover <> 'agent'");
  if (f.q?.trim()) { p.push(`%${f.q.trim().replace(/[%_]/g, "")}%`); where.push(`(t.contact_phone ilike $${p.length} or coalesce(ct.name, t.profile_name, '') ilike $${p.length})`); }
  p.push(Math.min(200, f.limit ?? 100));
  return (await db.query(`select v.id, t.contact_phone, coalesce(ct.name, t.profile_name) as contact_name, v.status, v.outcome, coalesce(v.started_at, v.created_at) as started_at,
      coalesce(l.created_at, v.created_at) as last_at, l.payload->>'text' as last_text, case when l.type='wa.in' then 'user' else l.payload->>'author' end as last_author,
      t.handover, v.processed_at is null as open, a.name as agent_name, cp.name as campaign_name
    from conversations v join whatsapp_sessions s on s.conversation_id=v.id and s.tenant_id=v.tenant_id join whatsapp_threads t on t.id=s.thread_id
    join agents a on a.id=v.agent_id left join contacts ct on ct.id=coalesce(v.contact_id, t.contact_id) left join campaigns cp on cp.id=v.campaign_id
    left join lateral (select e.type, e.payload, e.created_at from conversation_events e where e.conversation_id=v.id and e.type in ('wa.in','wa.out') order by e.created_at desc, e.seq desc limit 1) l on true
    where v.tenant_id=$1 and v.channel='whatsapp' and ${bc} ${where.length ? "and " + where.join(" and ") : ""}
    order by coalesce(l.created_at, v.created_at) desc limit $${p.length}`, p)).rows;
}

export interface ConversationView {
  id: string; status: string; outcome: string | null; summary: string | null; open: boolean; started_at: Date; ended_at: Date | null; agent_name: string; campaign_name: string | null;
  contact_phone: string; contact_name: string | null; handover: string; windowOpen: boolean; onDnc: boolean; messages: ThreadMessage[];
  fields: { key: string; label: string; value: string }[]; partial: boolean; chargedPaise: number | null;
}
const fmt = (v: unknown) => v === null || v === undefined ? "—" : typeof v === "boolean" ? (v ? "Yes" : "No") : String(v);
export async function getConversation(db: Q, tenantId: string, id: string, branchIds: BranchIds): Promise<ConversationView | null> {
  if (!isUuid(id)) return null;
  const p: unknown[] = [id, tenantId]; const bc = branchCond(branchIds, convBranch, p);
  const v = (await db.query(`select v.*, a.name as agent_name, cp.name as campaign_name, e."values" as extracted, u.amount_paise
    from conversations v join agents a on a.id=v.agent_id left join campaigns cp on cp.id=v.campaign_id left join extracted_results e on e.conversation_id=v.id
    left join usage_records u on u.conversation_id=v.id and u.product_id=v.product_id
    where v.id=$1 and v.tenant_id=$2 and v.channel='whatsapp' and ${bc}`, p)).rows[0];
  if (!v) return null;
  const t = await threadOfConversation(db, tenantId, id);
  if (!t) return null;
  const [messages, name, dnc, fields] = await Promise.all([
    conversationMessages(db, tenantId, id),
    db.query("select name from contacts where id=$1 and tenant_id=$2", [v.contact_id ?? t.contact_id, tenantId]).then(r => r.rows[0]?.name as string | undefined),
    db.query("select 1 from dnc_entries where phone=$2 and (tenant_id=$1 or tenant_id is null) limit 1", [tenantId, t.contact_phone]).then(r => r.rows.length > 0),
    db.query("select key, label from collect_fields where agent_id=$1 and tenant_id=$2 order by sort_order", [v.agent_id, tenantId]).then(r => r.rows as { key: string; label: string }[])]);
  // While the chat is open, show what the agent has captured so far.
  let values = (v.extracted ?? null) as Record<string, unknown> | null, partial = false;
  if (!values) { values = {}; partial = true; for (const r of (await db.query("select payload->'extracted' as x from conversation_events where conversation_id=$1 and type='wa.out' and payload ? 'extracted' order by created_at, seq", [id])).rows) Object.assign(values, r.x); }
  return { id, status: v.status, outcome: v.outcome, summary: v.summary, open: !v.processed_at, started_at: v.started_at ?? v.created_at, ended_at: v.ended_at, agent_name: v.agent_name, campaign_name: v.campaign_name,
    contact_phone: t.contact_phone, contact_name: name ?? t.profile_name, handover: t.handover, windowOpen: withinServiceWindow(t.last_inbound_at), onDnc: dnc, messages,
    fields: fields.map(f => ({ key: f.key, label: f.label, value: fmt(values![f.key]) })), partial, chargedPaise: v.amount_paise == null ? null : Number(v.amount_paise) };
}

async function assertConvAccess(db: Q, ctx: Ctx, id: string) {
  const p: unknown[] = [id, ctx.tenantId]; const bc = branchCond(ctx.branchIds, convBranch, p);
  if (!isUuid(id) || !(await db.query(`select 1 from conversations v join agents a on a.id=v.agent_id where v.id=$1 and v.tenant_id=$2 and v.channel='whatsapp' and ${bc}`, p)).rows.length)
    throw new UserError("That conversation was not found.");
}
export async function takeOver(db: Db, ctx: Ctx, id: string) { assertWrite(ctx); await assertConvAccess(db, ctx, id); try { await takeOverConversation(db, ctx.tenantId, id, ctx.userId); } catch (e) { friendly(e); } await audit(db, ctx, "whatsapp.take_over", "conversation", id); }
export async function handBack(db: Db, ctx: Ctx, id: string) { assertWrite(ctx); await assertConvAccess(db, ctx, id); try { await handBackConversation(db, ctx.tenantId, id, ctx.userId); } catch (e) { friendly(e); } await audit(db, ctx, "whatsapp.hand_back", "conversation", id); }
/** Close the chat now (instead of waiting 30 idle minutes): results, billing and webhooks run as usual. */
export async function closeNow(db: Db, ctx: Ctx, id: string) {
  assertWrite(ctx); await assertConvAccess(db, ctx, id);
  const r = await closeWhatsAppConversation(db, id, { reason: "manual" });
  if (!r.closed) throw new UserError("This conversation is already closed.");
  await audit(db, ctx, "whatsapp.close", "conversation", id);
}
export async function staffReply(db: Db, ctx: Ctx, id: string, text: string) {
  assertWrite(ctx); await assertConvAccess(db, ctx, id);
  try { await sendHumanReply(db, ctx.tenantId, id, ctx.userId, text); } catch (e) { friendly(e); }
}

/* ---------------------------------------------------------------- campaigns */

export interface WaCampaignInput { name: string; agentId: string; listId: string; templateId: string; variables: string[]; startsOn?: string | null; windowStart?: number; windowEnd?: number }
/** Draft WhatsApp campaign on the shared campaigns tables. DNC numbers are recorded as skipped and never messaged. */
export async function createWhatsAppCampaign(db: Db, ctx: Ctx, i: WaCampaignInput): Promise<{ id: string; contacts: number; skippedDnc: number }> {
  assertWrite(ctx);
  await requireWhatsApp(db, ctx);
  const name = i.name.trim(); if (!name || name.length > 120) throw new UserError("Give the campaign a name (up to 120 characters).");
  if (!isUuid(i.agentId) || !isUuid(i.listId) || !isUuid(i.templateId)) throw new UserError("Choose an agent, a contact list and a template.");
  const agent = (await db.query("select id, current_version, branch_id, status from agents where id=$1 and tenant_id=$2", [i.agentId, ctx.tenantId])).rows[0];
  if (!agent || !branchAllowed(ctx.branchIds, agent.branch_id) || agent.status === "archived") throw new UserError("That agent was not found.");
  if (!(await agentReadyForWhatsApp(db, ctx.tenantId, i.agentId))) throw new UserError("Switch this agent on for WhatsApp first (on the agent's page).");
  const list = (await db.query("select id, branch_id from contact_lists where id=$1 and tenant_id=$2", [i.listId, ctx.tenantId])).rows[0];
  if (!list || !branchAllowed(ctx.branchIds, list.branch_id)) throw new UserError("That contact list was not found.");
  const tpl = (await db.query("select id, status, variable_count from whatsapp_templates where id=$1 and tenant_id=$2", [i.templateId, ctx.tenantId])).rows[0];
  if (!tpl) throw new UserError("That template was not found.");
  if (tpl.status !== "APPROVED") throw new UserError("Only templates approved by WhatsApp can be sent. Sync templates to refresh their status.");
  const vars = i.variables.slice(0, Number(tpl.variable_count)).map(v => v.trim());
  if (vars.length < Number(tpl.variable_count) || vars.some(v => !/^(contact_name|business_name|custom:[A-Za-z0-9_ -]{1,64}|text:.{1,200})$/.test(v))) throw new UserError(`Fill all ${tpl.variable_count} template values.`);
  const ws = Math.max(9, Math.min(20, Math.round(i.windowStart ?? 9))), we = Math.max(ws + 1, Math.min(21, Math.round(i.windowEnd ?? 21)));
  const startsOn = i.startsOn && /^\d{4}-\d{2}-\d{2}$/.test(i.startsOn) ? i.startsOn : null;
  return tx(db, async c => {
    const camp = (await c.query(`insert into campaigns(tenant_id,agent_id,agent_version,list_id,branch_id,name,status,window_start,window_end,days,starts_on,max_attempts,retry_outcomes,concurrency,channel)
      values ($1,$2,$3,$4,$5,$6,'draft',$7,$8,'{0,1,2,3,4,5,6}',$9,1,'{}',5,'whatsapp') returning id`, [ctx.tenantId, i.agentId, agent.current_version, i.listId, list.branch_id ?? agent.branch_id ?? null, name, ws, we, startsOn])).rows[0].id as string;
    await c.query("insert into whatsapp_campaigns(campaign_id,tenant_id,template_id,variables) values ($1,$2,$3,$4)", [camp, ctx.tenantId, i.templateId, JSON.stringify(vars)]);
    const all = (await c.query(`select ct.id, exists (select 1 from dnc_entries d where d.phone=ct.phone and (d.tenant_id=$1 or d.tenant_id is null)) as dnc from contacts ct where ct.list_id=$2 and ct.tenant_id=$1`, [ctx.tenantId, i.listId])).rows;
    const ok = all.filter(r => !r.dnc).map(r => r.id), blocked = all.filter(r => r.dnc).map(r => r.id);
    if (!ok.length) throw new UserError("Nobody in this list can be messaged (empty list, or every number is on the do-not-contact list).");
    await c.query("insert into campaign_contacts(tenant_id,campaign_id,contact_id) select $1,$2,x from unnest($3::uuid[]) x", [ctx.tenantId, camp, ok]);
    if (blocked.length) await c.query("insert into campaign_contacts(tenant_id,campaign_id,contact_id,status,last_outcome) select $1,$2,x,'skipped_dnc','do_not_contact' from unnest($3::uuid[]) x", [ctx.tenantId, camp, blocked]);
    await audit(c, ctx, "whatsapp.campaign.create", "campaign", camp, { contacts: ok.length, skippedDnc: blocked.length, templateId: i.templateId });
    return { id: camp, contacts: ok.length, skippedDnc: blocked.length };
  });
}
/** Start / pause / resume / stop a WhatsApp campaign with WhatsApp's own checks (entitlement, wallet, approved template). */
export async function setWhatsAppCampaignStatus(db: Db, ctx: Ctx, id: string, action: "start" | "pause" | "resume" | "stop"): Promise<string> {
  assertWrite(ctx);
  const camp = isUuid(id) ? (await db.query(`select c.status, coalesce(c.branch_id, a.branch_id) as branch_id, t.status as tpl_status from campaigns c join agents a on a.id=c.agent_id
    join whatsapp_campaigns w on w.campaign_id=c.id join whatsapp_templates t on t.id=w.template_id where c.id=$1 and c.tenant_id=$2 and c.channel='whatsapp'`, [id, ctx.tenantId])).rows[0] : null;
  if (!camp || !branchAllowed(ctx.branchIds, camp.branch_id)) throw new UserError("That campaign was not found.");
  const next: Record<string, Record<string, string>> = { start: { draft: "running", scheduled: "running" }, pause: { running: "paused" }, resume: { paused: "running" }, stop: { draft: "stopped", running: "stopped", paused: "stopped", scheduled: "stopped" } };
  const to = next[action]?.[camp.status];
  if (!to) throw new UserError(`A ${camp.status} campaign cannot be ${action === "stop" ? "stopped" : action + "ed"}.`);
  if (to === "running") {
    await requireWhatsApp(db, ctx);
    if (camp.tpl_status !== "APPROVED") throw new UserError("The campaign's template is no longer approved by WhatsApp.");
    const w = (await db.query("select balance_paise, credit_limit_paise from wallets where tenant_id=$1", [ctx.tenantId])).rows[0];
    if (!canPlaceCall({ balancePaise: Number(w?.balance_paise ?? 0), creditLimitPaise: Number(w?.credit_limit_paise ?? 0) })) throw new UserError("Top up your wallet to send WhatsApp messages.");
  }
  await db.query("update campaigns set status=$3 where id=$1 and tenant_id=$2", [id, ctx.tenantId, to]);
  if (to === "stopped") await db.query("update campaign_contacts set locked_until=null where campaign_id=$1 and tenant_id=$2 and status in ('pending','retry')", [id, ctx.tenantId]);
  await audit(db, ctx, `whatsapp.campaign.${action}`, "campaign", id, { from: camp.status, to });
  return to;
}
export interface WaCampaignRow { id: string; name: string; status: string; template: string; agent_name: string; total: number; sent: number; skipped: number; created_at: Date }
export async function listWhatsAppCampaigns(db: Q, tenantId: string, branchIds: BranchIds): Promise<WaCampaignRow[]> {
  const p: unknown[] = [tenantId]; const bc = branchCond(branchIds, "coalesce(c.branch_id, a.branch_id)", p);
  return (await db.query(`select c.id, c.name, c.status, t.name as template, a.name as agent_name, c.created_at, count(cc.id)::int as total,
      count(cc.id) filter (where cc.status='done')::int as sent, count(cc.id) filter (where cc.status='skipped_dnc')::int as skipped
    from campaigns c join agents a on a.id=c.agent_id join whatsapp_campaigns w on w.campaign_id=c.id join whatsapp_templates t on t.id=w.template_id
    left join campaign_contacts cc on cc.campaign_id=c.id where c.tenant_id=$1 and c.channel='whatsapp' and ${bc} group by c.id, t.name, a.name order by c.created_at desc limit 100`, p)).rows;
}
/** "Now" facts for the campaign form. */
export const inSendingWindow = (now = new Date()) => isWithinWindow(now, { startHour: 9, endHour: 21, days: [0, 1, 2, 3, 4, 5, 6] });
