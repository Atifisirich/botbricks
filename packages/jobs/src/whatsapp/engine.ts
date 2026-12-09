/**
 * WhatsApp conversation engine: inbound messages -> conversations + conversation_events -> agent reply; delivery statuses;
 * close (idle / done / opt-out) -> transcript, extracted_results, usage + wallet, outbound webhook, exactly like post-call.
 *
 * Messages are stored as conversation_events: type 'wa.in' (person), 'wa.out' (agent / staff / template / system),
 * 'wa.handover', 'wa.error'. provider_event_id = the WhatsApp message id (wamid) so retries are recognised.
 */
import type { Pool, PoolClient } from "pg";
import { canPlaceCall, toE164IN } from "@botbricks/core";
import { meterChatConversation } from "@botbricks/billing";
import {
  OPT_OUT_CONFIRMATION, channelByPhoneNumberId, chatDisclosure, connectionFor, isOnDnc, sendWhatsAppTemplate, whatsappAdapterFor, whatsappEnvEnabled,
  type Turn, type WaEvent, type WaInboundMessage, type WaStatusUpdate, type WhatsAppAdapter, type WhatsAppChannelRow, type WhatsAppPlatformEnv,
} from "@botbricks/channels";
import { loadAgentSnapshot } from "../snapshot";
import { completeCampaignIfDone } from "../ingest";
import { conversationEventData, enqueueWebhookEvent } from "../outbound";
import { chatBrainFromEnv, type ChatBrain, type ChatTurn } from "./brain";
import { decideInbound, shouldClose, statusAdvances, withinServiceWindow, type Handover } from "./state";

type Q = Pool | PoolClient;
export interface WaDeps {
  now?: Date; brain?: ChatBrain; env?: WhatsAppPlatformEnv; processEnv?: Record<string, string | undefined>;
  /** Override adapters (tests). Defaults to whatsappAdapterFor(provider). */
  adapterFor?: (provider: string) => WhatsAppAdapter;
  log?: (o: Record<string, unknown>) => void;
}
const adapterOf = (d: WaDeps, provider: string) => d.adapterFor ? d.adapterFor(provider) : whatsappAdapterFor(provider, d.env);
const brainOf = (d: WaDeps) => d.brain ?? chatBrainFromEnv(d.processEnv ?? process.env);

export class WhatsAppUserError extends Error { constructor(m: string) { super(m); this.name = "UserError"; } }

// ---------------------------------------------------------------- gates

/** products.launched for 'whatsapp' OR WHATSAPP_ENABLED=on. */
export async function whatsappProductOn(db: Q, e: Record<string, string | undefined> = process.env): Promise<boolean> {
  if (whatsappEnvEnabled(e)) return true;
  return !!(await db.query("select launched from products where slug='whatsapp'")).rows[0]?.launched;
}
export async function whatsappProductId(db: Q): Promise<string> {
  const id = (await db.query("select id from products where slug='whatsapp'")).rows[0]?.id as string | undefined;
  if (!id) throw new Error("products row 'whatsapp' is missing (run the catalogue seed)");
  return id;
}
/** Non-expired entitlement for the 'whatsapp' product. */
export async function whatsappEntitled(db: Q, tenantId: string, now = new Date()): Promise<boolean> {
  const r = (await db.query("select e.expires_at from entitlements e join products p on p.id=e.product_id and p.slug='whatsapp' where e.tenant_id=$1", [tenantId])).rows[0];
  return !!r && (!r.expires_at || new Date(r.expires_at) > now);
}
/** Product on AND tenant entitled. Everything WhatsApp in the UI is hidden unless this is true. */
export async function whatsappAvailable(db: Q, tenantId: string, e: Record<string, string | undefined> = process.env, now = new Date()): Promise<boolean> {
  return (await whatsappProductOn(db, e)) && (await whatsappEntitled(db, tenantId, now));
}
async function walletOk(db: Q, tenantId: string) {
  const w = (await db.query("select balance_paise, credit_limit_paise from wallets where tenant_id=$1", [tenantId])).rows[0];
  return canPlaceCall({ balancePaise: Number(w?.balance_paise ?? 0), creditLimitPaise: Number(w?.credit_limit_paise ?? 0) });
}
/** The agent exists, is not archived, and is switched on for WhatsApp. */
export async function agentReadyForWhatsApp(db: Q, tenantId: string, agentId: string | null): Promise<boolean> {
  if (!agentId) return false;
  return (await db.query(`select 1 from agents a join whatsapp_agents w on w.agent_id=a.id and w.tenant_id=a.tenant_id and w.enabled
    where a.id=$1 and a.tenant_id=$2 and a.status <> 'archived'`, [agentId, tenantId])).rows.length > 0;
}

// ---------------------------------------------------------------- helpers

async function recordEvent(db: Q, tenantId: string, conversationId: string, type: string, payload: Record<string, unknown>, providerEventId: string | null, at: Date) {
  await db.query("insert into conversation_events(tenant_id,conversation_id,type,payload,provider_event_id,created_at) values ($1,$2,$3,$4,$5,$6) on conflict (conversation_id, provider_event_id) do nothing",
    [tenantId, conversationId, type, JSON.stringify(payload), providerEventId, at]);
  if (providerEventId && /^wamid\./.test(providerEventId))
    await db.query("insert into whatsapp_message_ids(wamid,tenant_id,conversation_id,created_at) values ($1,$2,$3,$4) on conflict (wamid) do update set conversation_id=coalesce(whatsapp_message_ids.conversation_id, excluded.conversation_id)",
      [providerEventId, tenantId, conversationId, at]);
}

export interface ThreadMessage { id: string; type: string; author: "user" | "agent" | "human" | "system"; text: string; template?: string; status?: string; error?: string; at: Date; wamid?: string }
/** Messages of a conversation in order (for the Inbox and the brain). */
export async function conversationMessages(db: Q, tenantId: string, conversationId: string): Promise<ThreadMessage[]> {
  const rows = (await db.query(`select id, type, payload, provider_event_id, created_at from conversation_events where tenant_id=$1 and conversation_id=$2 and type in ('wa.in','wa.out','wa.handover','wa.error')
    order by created_at, id`, [tenantId, conversationId])).rows;
  return rows.map(r => {
    const p = (r.payload ?? {}) as Record<string, any>;
    const author = r.type === "wa.in" ? "user" : r.type === "wa.out" ? (p.author === "human" ? "human" : p.author === "system" ? "system" : "agent") : "system";
    return { id: r.id, type: r.type, author, text: String(p.text ?? ""), template: p.template ?? undefined, status: p.status ?? undefined, error: p.error ?? undefined, at: r.created_at, wamid: r.provider_event_id ?? undefined };
  });
}
const toChat = (m: ThreadMessage[]): ChatTurn[] => m.filter(x => x.type === "wa.in" || (x.type === "wa.out" && x.author !== "system") ).map(x => ({ role: x.author === "user" ? "user" : x.author === "human" ? "human" : "agent", text: x.text, template: !!x.template }));

async function contactVars(db: Q, tenantId: string, contactId: string | null, businessName: string, profileName?: string | null): Promise<Record<string, string>> {
  const c = contactId ? (await db.query("select name, custom from contacts where id=$1 and tenant_id=$2", [contactId, tenantId])).rows[0] : null;
  return { ...Object.fromEntries(Object.entries((c?.custom ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v)])), contact_name: c?.name ?? profileName ?? "", business_name: businessName };
}
const findContact = async (db: Q, tenantId: string, phone: string) =>
  (await db.query("select id from contacts where tenant_id=$1 and phone=$2 order by created_at limit 1", [tenantId, toE164IN(phone) ?? phone])).rows[0]?.id as string | undefined ?? null;

async function upsertThread(db: Q, ch: WhatsAppChannelRow, phone: string, now: Date, o: { inbound?: boolean; profileName?: string | null; contactId?: string | null } = {}) {
  return (await db.query(`insert into whatsapp_threads(tenant_id,channel_id,contact_phone,contact_id,profile_name,last_inbound_at,last_activity_at)
    values ($1,$2,$3,$4,$5,$6,$7)
    on conflict (channel_id, contact_phone) do update set last_activity_at=excluded.last_activity_at,
      last_inbound_at=coalesce(excluded.last_inbound_at, whatsapp_threads.last_inbound_at),
      profile_name=coalesce(excluded.profile_name, whatsapp_threads.profile_name), contact_id=coalesce(whatsapp_threads.contact_id, excluded.contact_id)
    returning *`, [ch.tenantId, ch.id, phone, o.contactId ?? null, o.profileName ?? null, o.inbound ? now : null, now])).rows[0];
}

/** Open (unprocessed) conversation of a thread with its idle facts. */
async function openSession(db: Q, tenantId: string, conversationId: string | null) {
  if (!conversationId) return null;
  const r = (await db.query(`select v.id, v.agent_id, v.agent_version, v.contact_id, v.campaign_id, coalesce(max(e.created_at), v.started_at, v.created_at) as last_at,
      bool_or(e.type='wa.in') as has_in
    from conversations v left join conversation_events e on e.conversation_id=v.id and e.type in ('wa.in','wa.out')
    where v.id=$1 and v.tenant_id=$2 and v.processed_at is null group by v.id`, [conversationId, tenantId])).rows[0];
  return r ? { id: r.id as string, agentId: r.agent_id as string, agentVersion: r.agent_version as number, contactId: r.contact_id as string | null, campaignId: r.campaign_id as string | null,
    lastActivityAt: new Date(r.last_at), hasInbound: !!r.has_in } : null;
}

async function createConversation(db: Q, ch: WhatsAppChannelRow, threadId: string, o: { agentId: string; contactId: string | null; direction: "inbound" | "outbound"; ref: string; now: Date; campaignId?: string | null; campaignContactId?: string | null }) {
  const productId = await whatsappProductId(db);
  const a = (await db.query("select coalesce(live_version, current_version) as current_version, branch_id from agents where id=$1 and tenant_id=$2", [o.agentId, ch.tenantId])).rows[0];
  if (!a) throw new Error("agent not found for WhatsApp conversation");
  const camp = o.campaignId ? (await db.query("select agent_version, branch_id from campaigns where id=$1 and tenant_id=$2", [o.campaignId, ch.tenantId])).rows[0] : null;
  const id = (await db.query(`insert into conversations(tenant_id,product_id,channel,agent_id,agent_version,campaign_id,campaign_contact_id,contact_id,branch_id,direction,provider,provider_ref,status,started_at,created_at)
    values ($1,$2,'whatsapp',$3,$4,$5,$6,$7,$8,$9,$10,$11,'in_progress',$12,$12) returning id`,
    [ch.tenantId, productId, o.agentId, camp?.agent_version ?? a.current_version, o.campaignId ?? null, o.campaignContactId ?? null, o.contactId, camp?.branch_id ?? a.branch_id ?? null,
      o.direction, ch.provider, o.ref, o.now])).rows[0].id as string;
  await db.query("insert into whatsapp_sessions(conversation_id,tenant_id,thread_id) values ($1,$2,$3)", [id, ch.tenantId, threadId]);
  await db.query("update whatsapp_threads set open_conversation_id=$2 where id=$1", [threadId, id]);
  return id;
}
const channelRow = (r: any): WhatsAppChannelRow => ({ id: r.id, tenantId: r.tenant_id, provider: r.provider, phoneNumberId: r.config?.phone_number_id ?? "", wabaId: r.config?.waba_id ?? "",
  displayNumber: r.config?.display_number ?? "", agentId: r.config?.agent_id ?? null });

async function addOptOutToDnc(db: Q, tenantId: string, phone: string, conversationId: string | null) {
  await db.query(`insert into dnc_entries(tenant_id,phone,reason,branch_id) values ($1,$2,'opted out on WhatsApp',
    (select coalesce(v.branch_id, a.branch_id) from conversations v left join agents a on a.id=v.agent_id where v.id=$3::uuid)) on conflict do nothing`, [tenantId, phone, conversationId]);
  // Same as calls: pending campaign contacts with this number are skipped from now on.
  await db.query(`update campaign_contacts cc set status='skipped_dnc', last_outcome='do_not_contact', next_attempt_at=null, locked_until=null
    from contacts ct where ct.id=cc.contact_id and cc.tenant_id=$1 and ct.phone=$2 and cc.status in ('pending','retry')`, [tenantId, phone]);
}

// ---------------------------------------------------------------- inbound

export type InboundOutcome = { status: "ignored"; reason: string } | { status: "duplicate" } | { status: "recorded"; conversationId: string; reply: string; reason: string };

/** One inbound message, end to end. Idempotent on the WhatsApp message id. */
export async function handleInboundMessage(pool: Pool, m: WaInboundMessage, d: WaDeps = {}): Promise<InboundOutcome> {
  const now = d.now ?? new Date(), log = d.log ?? (() => {});
  const ch = await channelByPhoneNumberId(pool, m.phoneNumberId);
  if (!ch) return { status: "ignored", reason: "unknown phone_number_id" };
  const tenant = (await pool.query("select name, status from tenants where id=$1", [ch.tenantId])).rows[0];
  if (!tenant) return { status: "ignored", reason: "unknown tenant" };

  const fresh = await pool.query("insert into whatsapp_message_ids(wamid,tenant_id,created_at) values ($1,$2,$3) on conflict (wamid) do nothing returning wamid", [m.wamid, ch.tenantId, now]);
  if (!fresh.rowCount) return { status: "duplicate" };

  const client = await pool.connect();
  let conversationId: string, staleId: string | null = null, decision: ReturnType<typeof decideInbound>, handover: Handover, agentId: string | null;
  try {
    await client.query("begin");
    const contactId = await findContact(client, ch.tenantId, m.from);
    const thread = await upsertThread(client, ch, m.from, now, { inbound: true, profileName: m.profileName ?? null, contactId });
    await client.query("select 1 from whatsapp_threads where id=$1 for update", [thread.id]);
    const open = await openSession(client, ch.tenantId, thread.open_conversation_id);
    handover = thread.handover as Handover;
    agentId = open?.agentId ?? ch.agentId;
    decision = decideInbound({
      tenantActive: tenant.status === "active", productOn: await whatsappProductOn(client, d.processEnv), entitled: await whatsappEntitled(client, ch.tenantId, now),
      walletOk: await walletOk(client, ch.tenantId), agentReady: await agentReadyForWhatsApp(client, ch.tenantId, agentId), onDnc: await isOnDnc(client, ch.tenantId, m.from),
      handover, open,
    }, m.text, now);
    if (decision.session === "continue" && open) conversationId = open.id;
    else {
      if (open) staleId = open.id;
      if (!agentId) { await client.query("rollback"); log({ level: "warn", tenant_id: ch.tenantId, msg: "whatsapp message with no agent on the number" }); return { status: "ignored", reason: "no agent configured for this number" }; }
      conversationId = await createConversation(client, ch, thread.id, { agentId, contactId: thread.contact_id ?? contactId, direction: "inbound", ref: `${ch.id}:${m.wamid}`, now });
    }
    await recordEvent(client, ch.tenantId, conversationId, "wa.in", { author: "user", text: m.text, msg_type: m.type, profile: m.profileName ?? null, at: m.at }, m.wamid, now);
    await client.query("commit");
  } catch (e) { await client.query("rollback").catch(() => {}); await pool.query("delete from whatsapp_message_ids where wamid=$1 and conversation_id is null", [m.wamid]); throw e; }
  finally { client.release(); }

  if (staleId) await closeWhatsAppConversation(pool, staleId, { ...d, now, reason: "idle" }).catch(e => log({ level: "error", conversation_id: staleId, msg: "close stale failed", err: (e as Error).message }));

  if (decision.optOut) {
    await addOptOutToDnc(pool, ch.tenantId, m.from, conversationId);
    if (decision.reply === "opt_out_confirmation") await sendAndRecord(pool, ch, conversationId, m.from, OPT_OUT_CONFIRMATION, "system", d).catch(e => log({ level: "error", msg: "opt-out confirmation failed", err: (e as Error).message }));
    await closeWhatsAppConversation(pool, conversationId, { ...d, now, reason: "opted_out", outcome: "Opted out" });
    return { status: "recorded", conversationId, reply: decision.reply, reason: decision.reason };
  }
  if (decision.reply === "agent") {
    try { await agentReply(pool, ch, conversationId, m.from, tenant.name, d); }
    catch (e) {
      log({ level: "error", tenant_id: ch.tenantId, conversation_id: conversationId, msg: "agent reply failed", err: (e as Error).message });
      await recordEvent(pool, ch.tenantId, conversationId, "wa.error", { text: "The agent could not reply. A team member can answer from the Inbox.", error: String((e as Error).message).slice(0, 300) }, null, now);
    }
  }
  return { status: "recorded", conversationId, reply: decision.reply, reason: decision.reason };
}

async function sendAndRecord(pool: Pool, ch: WhatsAppChannelRow, conversationId: string, to: string, text: string, author: "agent" | "human" | "system", d: WaDeps, extra: Record<string, unknown> = {}) {
  const now = d.now ?? new Date();
  const adapter = adapterOf(d, ch.provider);
  const r = await adapter.sendText(await connectionFor(pool, ch, d.env), to, text);
  await recordEvent(pool, ch.tenantId, conversationId, "wa.out", { author, text, status: "sent", ...extra }, r.messageId, now);
  await pool.query("update whatsapp_threads set last_activity_at=$3 where channel_id=$1 and contact_phone=$2", [ch.id, to, now]);
  return r.messageId;
}

async function agentReply(pool: Pool, ch: WhatsAppChannelRow, conversationId: string, to: string, businessName: string, d: WaDeps) {
  const now = d.now ?? new Date();
  const conv = (await pool.query("select agent_id, agent_version, contact_id from conversations where id=$1 and tenant_id=$2", [conversationId, ch.tenantId])).rows[0];
  const thread = (await pool.query("select profile_name from whatsapp_threads where channel_id=$1 and contact_phone=$2", [ch.id, to])).rows[0];
  const agent = await loadAgentSnapshot(pool, conv.agent_id, conv.agent_version);
  const msgs = await conversationMessages(pool, ch.tenantId, conversationId);
  const vars = await contactVars(pool, ch.tenantId, conv.contact_id, businessName, thread?.profile_name);
  const r = await brainOf(d).reply({ agent, businessName, vars, history: toChat(msgs) });
  // AI disclosure on the agent's first own message of the session (templates are not the agent's own words).
  const first = !msgs.some(x => x.type === "wa.out" && x.author === "agent" && !x.template);
  const text = first ? chatDisclosure(r.reply || "How can I help you?", businessName) : (r.reply || "Thank you. Our team will get back to you.");
  await sendAndRecord(pool, ch, conversationId, to, text, "agent", d, Object.keys(r.extracted).length ? { extracted: r.extracted } : {});
  if (r.handover) await setHandover(pool, ch.tenantId, conversationId, "requested", null, now);
  if (r.done) await closeWhatsAppConversation(pool, conversationId, { ...d, now, reason: "done", outcome: r.outcome });
}

// ---------------------------------------------------------------- statuses

export async function handleStatus(pool: Pool, s: WaStatusUpdate, d: WaDeps = {}): Promise<boolean> {
  const row = (await pool.query(`select m.conversation_id, m.tenant_id from whatsapp_message_ids m join channels c on c.tenant_id=m.tenant_id and c.config->>'phone_number_id'=$2
    where m.wamid=$1 and m.conversation_id is not null`, [s.wamid, s.phoneNumberId])).rows[0];
  if (!row) return false;
  const ev = (await pool.query("select id, payload from conversation_events where conversation_id=$1 and provider_event_id=$2", [row.conversation_id, s.wamid])).rows[0];
  if (!ev || !statusAdvances((ev.payload as Record<string, unknown>)?.status as string | undefined, s.status)) return false;
  await pool.query("update conversation_events set payload = payload || $2::jsonb where id=$1", [ev.id, JSON.stringify({ status: s.status, ...(s.error ? { error: s.error.slice(0, 300) } : {}), status_at: s.at })]);
  d.log?.({ level: s.status === "failed" ? "warn" : "debug", conversation_id: row.conversation_id, msg: `whatsapp status ${s.status}` });
  return true;
}

/** Process a parsed webhook batch. Each event is isolated; one failure does not stop the others (it is rethrown at the end so Meta retries). */
export async function processWhatsAppEvents(pool: Pool, events: WaEvent[], d: WaDeps = {}): Promise<{ messages: number; statuses: number; duplicates: number; ignored: number }> {
  const out = { messages: 0, statuses: 0, duplicates: 0, ignored: 0 }; let firstError: unknown = null;
  for (const e of events) {
    try {
      if (e.kind === "message") {
        const r = await handleInboundMessage(pool, e, d);
        if (r.status === "recorded") out.messages++; else if (r.status === "duplicate") out.duplicates++; else out.ignored++;
      } else if (await handleStatus(pool, e, d)) out.statuses++;
    } catch (err) { firstError ??= err; d.log?.({ level: "error", msg: "whatsapp event failed", err: (err as Error).message }); }
  }
  if (firstError) throw firstError;
  return out;
}

// ---------------------------------------------------------------- close (= post-call processing for chat)

export interface CloseOpts extends WaDeps { reason: "idle" | "done" | "opted_out" | "manual"; outcome?: string }

/** Idempotent. Fills transcripts, extracted_results, usage_records (+wallet), campaign contact, outbound webhook, like processResult. */
export async function closeWhatsAppConversation(pool: Pool, conversationId: string, o: CloseOpts): Promise<{ closed: boolean; chargedPaise: number }> {
  const now = o.now ?? new Date();
  const conv = (await pool.query("select * from conversations where id=$1 and channel='whatsapp'", [conversationId])).rows[0];
  if (!conv || conv.processed_at) return { closed: false, chargedPaise: 0 };
  const msgs = await conversationMessages(pool, conv.tenant_id, conversationId);
  const businessName = (await pool.query("select name from tenants where id=$1", [conv.tenant_id])).rows[0]?.name ?? "";
  const agent = await loadAgentSnapshot(pool, conv.agent_id, conv.agent_version);
  const vars = await contactVars(pool, conv.tenant_id, conv.contact_id, businessName);
  const chat = toChat(msgs);
  const hasIn = msgs.some(m => m.type === "wa.in");
  // Partial answers the agent captured while chatting, then the end-of-chat summary on top.
  const partial: Record<string, unknown> = {};
  for (const ev of (await pool.query("select payload from conversation_events where conversation_id=$1 and type='wa.out' and payload ? 'extracted' order by created_at, seq", [conversationId])).rows)
    Object.assign(partial, (ev.payload as Record<string, unknown>).extracted as Record<string, unknown>);
  let summary: Awaited<ReturnType<ChatBrain["summarize"]>> = { extracted: {} };
  if (hasIn) { try { summary = await brainOf(o).summarize({ agent, businessName, vars, history: chat }); } catch (e) { o.log?.({ level: "error", conversation_id: conversationId, msg: "summary failed", err: (e as Error).message }); } }
  const extracted = { ...partial, ...summary.extracted };
  const outcome = o.outcome ?? summary.outcome ?? (hasIn ? undefined : "No reply");
  const delivered = msgs.some(m => m.type === "wa.out" && m.status !== "failed");
  const connected = hasIn || delivered;
  const templateMessages = msgs.filter(m => m.type === "wa.out" && m.template && m.status !== "failed").length;
  const startedAt = new Date(conv.started_at ?? conv.created_at), lastAt = msgs.length ? new Date(msgs[msgs.length - 1]!.at) : startedAt;
  const turns: Turn[] = msgs.filter(m => m.type === "wa.in" || m.type === "wa.out").map(m => ({ role: m.author === "user" ? "user" : m.author === "system" ? "system" : "agent",
    text: (m.author === "human" ? "[Team] " : m.template ? `[Template ${m.template}] ` : "") + m.text, at: new Date(m.at).toISOString() }));

  const client = await pool.connect(); let charged = 0;
  try {
    await client.query("begin");
    const locked = (await client.query("select processed_at from conversations where id=$1 for update", [conversationId])).rows[0];
    if (locked?.processed_at) { await client.query("rollback"); return { closed: false, chargedPaise: 0 }; }
    await client.query(`update conversations set status=$2, outcome=$3, sentiment=$4, summary=$5, duration_sec=$6, ended_at=$7, processed_at=$8 where id=$1`,
      [conversationId, connected ? "completed" : "failed", outcome ?? null, summary.sentiment ?? null, summary.summary ?? (o.reason === "opted_out" ? "Contact opted out on WhatsApp." : null),
        Math.max(0, Math.round((lastAt.getTime() - startedAt.getTime()) / 1000)), lastAt, now]);
    await client.query("insert into transcripts(tenant_id,conversation_id,turns) values ($1,$2,$3) on conflict (conversation_id) do nothing", [conv.tenant_id, conversationId, JSON.stringify(turns)]);
    await client.query(`insert into extracted_results(tenant_id,conversation_id,agent_id,"values") values ($1,$2,$3,$4) on conflict (conversation_id) do nothing`, [conv.tenant_id, conversationId, conv.agent_id, JSON.stringify(extracted)]);
    const m = await meterChatConversation(client, { tenantId: conv.tenant_id, productId: conv.product_id, conversationId, templateMessages, rawSeconds: Math.round((lastAt.getTime() - startedAt.getTime()) / 1000), provider: conv.provider ?? "whatsapp", connected });
    charged = m.amountPaise;
    if (conv.campaign_contact_id) await client.query("update campaign_contacts set status='done', last_outcome=$2, locked_until=null where id=$1 and tenant_id=$3 and status <> 'skipped_dnc'",
      [conv.campaign_contact_id, outcome ?? (connected ? "completed" : "failed"), conv.tenant_id]);
    await client.query("update whatsapp_threads set open_conversation_id=null where open_conversation_id=$1", [conversationId]);
    await recordEvent(client, conv.tenant_id, conversationId, "wa.closed", { reason: o.reason }, `closed:${conversationId}`, now);
    await client.query("commit");
  } catch (e) { await client.query("rollback").catch(() => {}); throw e; } finally { client.release(); }

  const data = await conversationEventData(pool, conv.tenant_id, conversationId);
  if (data) await enqueueWebhookEvent(pool, conv.tenant_id, "conversation.completed", conversationId, { ...data, channel: "whatsapp" }, now);
  if (conv.campaign_id) await completeCampaignIfDone(pool, conv.tenant_id, conv.campaign_id, now);
  return { closed: true, chargedPaise: charged };
}

/** Close sessions idle past the rules in state.ts. Run from the tick. */
export async function closeIdleWhatsAppConversations(pool: Pool, d: WaDeps = {}, limit = 200): Promise<number> {
  const now = d.now ?? new Date();
  const rows = (await pool.query(`select v.id, coalesce(max(e.created_at), v.started_at, v.created_at) as last_at, bool_or(e.type='wa.in') as has_in
    from conversations v left join conversation_events e on e.conversation_id=v.id and e.type in ('wa.in','wa.out')
    where v.channel='whatsapp' and v.processed_at is null and v.status in ('queued','in_progress')
    group by v.id order by 2 limit $1`, [limit])).rows;
  let n = 0;
  for (const r of rows) {
    if (!shouldClose({ lastActivityAt: new Date(r.last_at), hasInbound: !!r.has_in }, now)) continue;
    try { if ((await closeWhatsAppConversation(pool, r.id, { ...d, now, reason: "idle" })).closed) n++; }
    catch (e) { d.log?.({ level: "error", conversation_id: r.id, msg: "idle close failed", err: (e as Error).message }); }
  }
  return n;
}

// ---------------------------------------------------------------- human handover

export interface ThreadRow { id: string; tenant_id: string; channel_id: string; contact_phone: string; contact_id: string | null; profile_name: string | null; last_inbound_at: Date | null; open_conversation_id: string | null; handover: Handover }
/** The thread (contact on a number) a conversation belongs to. Tenant-scoped. */
export async function threadOfConversation(db: Q, tenantId: string, conversationId: string): Promise<ThreadRow | undefined> {
  return (await db.query("select t.* from whatsapp_sessions s join whatsapp_threads t on t.id=s.thread_id and t.tenant_id=s.tenant_id where s.conversation_id=$1 and s.tenant_id=$2", [conversationId, tenantId])).rows[0];
}

async function setHandover(db: Q, tenantId: string, conversationId: string, to: Handover, userId: string | null, now: Date, note?: string) {
  const t = await threadOfConversation(db, tenantId, conversationId);
  if (!t) throw new WhatsAppUserError("That conversation was not found.");
  await db.query("update whatsapp_threads set handover=$3, handover_by=$4, handover_at=$5 where id=$1 and tenant_id=$2", [t.id, tenantId, to, to === "agent" ? null : userId, now]);
  await recordEvent(db, tenantId, conversationId, "wa.handover", { to, by: userId, text: note ?? (to === "human" ? "A team member took over." : to === "agent" ? "Handed back to the agent." : "The contact asked for a person.") }, null, now);
  return t;
}
/** A team member takes over: the agent stops replying on this contact's thread until handed back. */
export const takeOverConversation = (pool: Pool, tenantId: string, conversationId: string, userId: string, now = new Date()) => setHandover(pool, tenantId, conversationId, "human", userId, now);
/** Hand the thread back to the agent: it answers the next message again. */
export const handBackConversation = (pool: Pool, tenantId: string, conversationId: string, userId: string, now = new Date()) => setHandover(pool, tenantId, conversationId, "agent", userId, now);

/** Staff reply typed in the Inbox. Only inside the 24-hour window (outside it, send an approved template). Takes over the thread. */
export async function sendHumanReply(pool: Pool, tenantId: string, conversationId: string, userId: string, text: string, d: WaDeps = {}): Promise<string> {
  const now = d.now ?? new Date();
  const body = text.trim();
  if (!body) throw new WhatsAppUserError("Type a message first.");
  if (body.length > 4096) throw new WhatsAppUserError("Messages can be at most 4096 characters.");
  const t = await threadOfConversation(pool, tenantId, conversationId);
  if (!t) throw new WhatsAppUserError("That conversation was not found.");
  if (!withinServiceWindow(t.last_inbound_at, now)) throw new WhatsAppUserError("More than 24 hours have passed since this person last wrote. WhatsApp only allows an approved template now.");
  if (await isOnDnc(pool, tenantId, t.contact_phone)) throw new WhatsAppUserError("This number is on the do-not-contact list.");
  const chr = (await pool.query("select id, tenant_id, provider, config from channels where id=$1 and tenant_id=$2", [t.channel_id, tenantId])).rows[0];
  if (!chr) throw new WhatsAppUserError("The WhatsApp number for this conversation is no longer connected.");
  const ch = channelRow(chr);
  if (t.handover !== "human") await setHandover(pool, tenantId, conversationId, "human", userId, now);
  let target = (await openSession(pool, tenantId, t.open_conversation_id))?.id ?? null;
  if (!target) { // the session closed meanwhile: the staff reply opens a new one on the same thread
    const agentId = (await pool.query("select agent_id from conversations where id=$1 and tenant_id=$2", [conversationId, tenantId])).rows[0]?.agent_id as string;
    target = await createConversation(pool, ch, t.id, { agentId, contactId: t.contact_id, direction: "outbound", ref: `${ch.id}:staff:${userId}:${now.getTime()}`, now });
  }
  return sendAndRecord(pool, ch, target, t.contact_phone, body, "human", { ...d, now }, { by: userId });
}

// ---------------------------------------------------------------- outbound templates

export interface StartTemplateInput {
  tenantId: string; to: string; templateName: string; language: string; variables?: string[];
  /** Agent that answers replies. Defaults to the number's agent. */
  agentId?: string; campaignId?: string | null; campaignContactId?: string | null; contactId?: string | null; channelId?: string;
}
/**
 * Send an approved template AND record it so replies flow into the Inbox: creates/continues the thread and a conversation
 * (direction outbound) with a 'wa.out' template event. For workflows and campaigns. Throws WhatsAppRuleError / WhatsAppSendError /
 * WhatsAppUserError. Does not check the 9 am-9 pm window, wallet or entitlement: campaign dispatch and callers do.
 */
export async function startWhatsAppTemplateConversation(pool: Pool, i: StartTemplateInput, d: WaDeps = {}): Promise<{ conversationId: string; messageId: string }> {
  const now = d.now ?? new Date();
  const chr = (await pool.query(`select c.id, c.tenant_id, c.provider, c.config from channels c join products p on p.id=c.product_id and p.slug='whatsapp'
    where c.tenant_id=$1 and c.provider in ('whatsapp_cloud','whatsapp_mock') and ($2::uuid is null or c.id=$2) order by c.id limit 1`, [i.tenantId, i.channelId ?? null])).rows[0];
  if (!chr) throw new WhatsAppUserError("No WhatsApp number is connected for this business.");
  const ch = channelRow(chr);
  const agentId = i.agentId ?? ch.agentId;
  if (!agentId) throw new WhatsAppUserError("Choose the agent that answers replies on this number first.");
  const sent = await sendWhatsAppTemplate(pool, { tenantId: i.tenantId, to: i.to, templateName: i.templateName, language: i.language, variables: i.variables, channelId: ch.id },
    { env: d.env, adapter: adapterOf(d, ch.provider) });
  const client = await pool.connect(); let conversationId: string, stale: string | null = null;
  try {
    await client.query("begin");
    const contactId = i.contactId ?? await findContact(client, i.tenantId, sent.to);
    const thread = await upsertThread(client, ch, sent.to, now, { contactId });
    await client.query("select 1 from whatsapp_threads where id=$1 for update", [thread.id]);
    const open = await openSession(client, i.tenantId, thread.open_conversation_id);
    if (open && !i.campaignId && !shouldClose(open, now)) conversationId = open.id; // mid-chat workflow message: same session
    else {
      if (open) stale = open.id;
      conversationId = await createConversation(client, ch, thread.id, { agentId, contactId, direction: "outbound", ref: `${ch.id}:${sent.messageId}`, now, campaignId: i.campaignId, campaignContactId: i.campaignContactId });
    }
    await recordEvent(client, i.tenantId, conversationId, "wa.out", { author: "agent", text: sent.body, template: i.templateName, language: i.language, status: "sent" }, sent.messageId, now);
    await client.query("commit");
  } catch (e) { await client.query("rollback").catch(() => {}); throw e; } finally { client.release(); }
  if (stale) await closeWhatsAppConversation(pool, stale, { ...d, now, reason: "idle" }).catch(e => d.log?.({ level: "error", conversation_id: stale, msg: "close stale failed", err: (e as Error).message }));
  return { conversationId, messageId: sent.messageId };
}

