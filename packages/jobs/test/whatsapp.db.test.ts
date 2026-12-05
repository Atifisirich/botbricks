/** WhatsApp engine against real Postgres (same harness as runtime.test.ts: needs local Postgres + psql; `bash scripts/db-reset.sh`). */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import pg from "pg";
import { execSync } from "node:child_process";
import { randomUUID as uuid } from "node:crypto";
import { MockWhatsAppAdapter, parseWebhook, mockInboundBody, mockStatusBody } from "@botbricks/channels";
import {
  MockChatBrain, closeIdleWhatsAppConversations, handBackConversation, processWhatsAppEvents, runWhatsAppTick, sendHumanReply, startWhatsAppTemplateConversation,
  takeOverConversation, whatsappDispatchTick, type WaDeps,
} from "../src/index";

const DB = "botbricks_whatsapp_test";
const cfg = { host: "localhost", user: "postgres", password: process.env.PGPASSWORD ?? "postgres", database: DB };
let pool: pg.Pool; let callingId: string; let waId: string;
const NOW = new Date("2026-12-07T05:30:00Z"); // Monday 11:00 IST
const later = (min: number) => new Date(NOW.getTime() + min * 60000);

let adapter: MockWhatsAppAdapter;
const deps = (now = NOW): WaDeps => ({ now, brain: new MockChatBrain(), adapterFor: () => adapter, processEnv: { WHATSAPP_ENABLED: "on" } });
const inbound = (pnid: string, from: string, text: string, now = NOW, wamid?: string) => parseWebhook(mockInboundBody({ phoneNumberId: pnid, from, text, at: now, wamid }));

async function setup(o: { balance?: number; entitled?: boolean; contacts?: string[] } = {}) {
  const t = uuid(), pnid = String(Math.floor(Math.random() * 1e12));
  await pool.query("insert into tenants(id,name) values ($1,'Sloka WA')", [t]);
  if (o.entitled !== false) await pool.query("insert into entitlements(tenant_id,product_id,max_active_agents,max_users,max_concurrent,bundled_remaining) values ($1,$2,3,5,5,0)", [t, waId]);
  await pool.query("insert into wallets(tenant_id,balance_paise) values ($1,$2)", [t, o.balance ?? 100000]);
  const agent = (await pool.query("insert into agents(tenant_id,product_id,name,status) values ($1,$2,'Fees','active') returning id", [t, callingId])).rows[0].id;
  await pool.query("insert into agent_versions(tenant_id,agent_id,version,config) values ($1,$2,1,$3)", [t, agent, JSON.stringify({ openingLine: "Hello {{contact_name}}.", instructions: "Fees", outcomes: ["Promised", "Dispute"], languages: ["en"],
    fields: [{ key: "will_pay", label: "Will you pay this week", type: "yes_no" }] })]);
  await pool.query("insert into whatsapp_agents(agent_id,tenant_id,enabled) values ($1,$2,true)", [agent, t]);
  const ch = (await pool.query("insert into channels(tenant_id,product_id,provider,config) values ($1,$2,'whatsapp_mock',$3) returning id", [t, waId, JSON.stringify({ phone_number_id: pnid, waba_id: "1", display_number: "+918000000000", agent_id: agent })])).rows[0].id;
  const tpl = (await pool.query("insert into whatsapp_templates(tenant_id,channel_id,name,language,status,body,variable_count) values ($1,$2,'fee_reminder','en','APPROVED','Hi {{1}}, fee due. I am an automated assistant.',1) returning id", [t, ch])).rows[0].id;
  const list = (await pool.query("insert into contact_lists(tenant_id,name) values ($1,'L') returning id", [t])).rows[0].id;
  for (const [i, ph] of (o.contacts ?? []).entries()) await pool.query("insert into contacts(tenant_id,list_id,name,phone) values ($1,$2,$3,$4)", [t, list, "P" + i, ph]);
  return { t, agent, ch, pnid, tpl, list };
}
const events = async (conv: string) => (await pool.query("select type, payload from conversation_events where conversation_id=$1 order by created_at, seq", [conv])).rows;

beforeAll(async () => {
  execSync(`bash scripts/db-reset.sh ${DB}`, { cwd: "../..", env: { ...process.env, PGPASSWORD: cfg.password }, stdio: "pipe" });
  pool = new pg.Pool(cfg);
  callingId = (await pool.query("select id from products where slug='calling'")).rows[0].id;
  waId = (await pool.query("select id from products where slug='whatsapp'")).rows[0].id;
});
afterAll(async () => { await pool.end(); });

describe("inbound", () => {
  it("creates a whatsapp conversation, replies with the AI disclosure, ignores retries", async () => {
    adapter = new MockWhatsAppAdapter();
    const s = await setup();
    const ev = inbound(s.pnid, "+919811111111", "hi", NOW, "wamid.in.dup1");
    const r = await processWhatsAppEvents(pool, ev, deps());
    expect(r.messages).toBe(1);
    const conv = (await pool.query("select * from conversations where tenant_id=$1", [s.t])).rows[0];
    expect(conv).toMatchObject({ channel: "whatsapp", product_id: waId, direction: "inbound", status: "in_progress", provider: "whatsapp_mock" });
    expect(adapter.outbox).toHaveLength(1);
    expect(adapter.outbox[0]!.body).toMatch(/automated assistant/i);
    expect((await events(conv.id)).map(e => e.type)).toEqual(["wa.in", "wa.out"]);
    expect((await processWhatsAppEvents(pool, ev, deps())).duplicates).toBe(1);
    expect(adapter.outbox).toHaveLength(1);
  });
  it("delivery statuses only move forward", async () => {
    adapter = new MockWhatsAppAdapter();
    const s = await setup();
    await processWhatsAppEvents(pool, inbound(s.pnid, "+919811111112", "hi"), deps());
    const out = adapter.outbox[0]!;
    await processWhatsAppEvents(pool, parseWebhook(mockStatusBody({ phoneNumberId: s.pnid, to: out.to, wamid: out.id, status: "read" })), deps());
    await processWhatsAppEvents(pool, parseWebhook(mockStatusBody({ phoneNumberId: s.pnid, to: out.to, wamid: out.id, status: "delivered" })), deps());
    const p = (await pool.query("select payload from conversation_events where provider_event_id=$1", [out.id])).rows[0].payload;
    expect(p.status).toBe("read");
  });
  it("STOP adds the number to DNC, confirms once, closes the chat", async () => {
    adapter = new MockWhatsAppAdapter();
    const s = await setup();
    await processWhatsAppEvents(pool, inbound(s.pnid, "+919811111113", "STOP"), deps());
    expect((await pool.query("select reason from dnc_entries where tenant_id=$1 and phone='+919811111113'", [s.t])).rows[0]?.reason).toBe("opted out on WhatsApp");
    expect(adapter.outbox).toHaveLength(1);
    const conv = (await pool.query("select * from conversations where tenant_id=$1", [s.t])).rows[0];
    expect(conv.outcome).toBe("Opted out"); expect(conv.processed_at).not.toBeNull();
    // after opting out, the agent never replies again
    await processWhatsAppEvents(pool, inbound(s.pnid, "+919811111113", "hello?", later(1)), deps(later(1)));
    expect(adapter.outbox).toHaveLength(1);
  });
  it("take over stops the agent; staff reply is sent; hand back resumes", async () => {
    adapter = new MockWhatsAppAdapter();
    const s = await setup();
    await processWhatsAppEvents(pool, inbound(s.pnid, "+919811111114", "hi"), deps());
    const conv = (await pool.query("select id from conversations where tenant_id=$1", [s.t])).rows[0].id;
    const user = uuid();
    await takeOverConversation(pool, s.t, conv, user, later(1));
    await processWhatsAppEvents(pool, inbound(s.pnid, "+919811111114", "are you there?", later(2)), deps(later(2)));
    expect(adapter.outbox).toHaveLength(1);
    await sendHumanReply(pool, s.t, conv, user, "Yes, this is Priya from the office.", deps(later(3)));
    expect(adapter.outbox).toHaveLength(2);
    await handBackConversation(pool, s.t, conv, user, later(4));
    await processWhatsAppEvents(pool, inbound(s.pnid, "+919811111114", "yes", later(5)), deps(later(5)));
    expect(adapter.outbox).toHaveLength(3);
    // another tenant cannot take over this conversation
    await expect(takeOverConversation(pool, uuid(), conv, user)).rejects.toThrow(/not found/);
  });
  it("no entitlement / low wallet: message recorded, agent silent", async () => {
    adapter = new MockWhatsAppAdapter();
    const a = await setup({ entitled: false }), b = await setup({ balance: 0 });
    await processWhatsAppEvents(pool, [...inbound(a.pnid, "+919811111115", "hi"), ...inbound(b.pnid, "+919811111116", "hi")], deps());
    expect(adapter.outbox).toHaveLength(0);
    expect((await pool.query("select count(*)::int n from conversation_events e join conversations v on v.id=e.conversation_id where v.tenant_id in ($1,$2) and e.type='wa.in'", [a.t, b.t])).rows[0].n).toBe(2);
  });
});

describe("close + billing", () => {
  it("idle chat closes after 30 minutes: extracted_results, usage per conversation, wallet, webhook", async () => {
    adapter = new MockWhatsAppAdapter();
    const s = await setup();
    await pool.query("insert into webhooks(tenant_id,url,secret,events) values ($1,'https://hooks.example.com/x','whsec_test','{conversation.completed}')", [s.t]);
    // a second question keeps the chat open after "yes" (with one field the agent finishes and closes at once)
    await pool.query("update agent_versions set config = jsonb_set(config, '{fields}', config->'fields' || '[{\"key\":\"notes\",\"label\":\"Anything else\",\"type\":\"text\"}]'::jsonb) where agent_id=$1", [s.agent]);
    await processWhatsAppEvents(pool, inbound(s.pnid, "+919811111117", "hi"), deps());
    await processWhatsAppEvents(pool, inbound(s.pnid, "+919811111117", "yes", later(1)), deps(later(1)));
    // the close sweep is global (other tests' chats share the database), so check this tenant's chat, not the global count
    const open = async () => (await pool.query("select count(*)::int n from conversations where tenant_id=$1 and channel='whatsapp' and processed_at is null", [s.t])).rows[0].n;
    await closeIdleWhatsAppConversations(pool, deps(later(20))); expect(await open()).toBe(1);
    await closeIdleWhatsAppConversations(pool, deps(later(40))); expect(await open()).toBe(0);
    const conv = (await pool.query("select * from conversations where tenant_id=$1", [s.t])).rows[0];
    expect(conv.status).toBe("completed");
    expect((await pool.query("select \"values\" from extracted_results where conversation_id=$1", [conv.id])).rows[0].values).toMatchObject({ will_pay: true });
    const u = (await pool.query("select unit, billed_units, amount_paise from usage_records where conversation_id=$1", [conv.id])).rows[0];
    expect(u.unit).toBe("conversation"); expect(Number(u.billed_units)).toBe(1); expect(Number(u.amount_paise)).toBe(100); // placeholder rate card (seed)
    expect(Number((await pool.query("select balance_paise from wallets where tenant_id=$1", [s.t])).rows[0].balance_paise)).toBe(100000 - 100);
    expect((await pool.query("select count(*)::int n from webhook_deliveries where tenant_id=$1 and event='conversation.completed'", [s.t])).rows[0].n).toBe(1);
    expect((await pool.query("select jsonb_array_length(turns) n from transcripts where conversation_id=$1", [conv.id])).rows[0].n).toBeGreaterThanOrEqual(4);
    // idempotent
    await closeIdleWhatsAppConversations(pool, deps(later(90)));
    expect((await pool.query("select count(*)::int n from usage_records where conversation_id=$1", [conv.id])).rows[0].n).toBe(1);
  });
});

describe("outbound", () => {
  it("campaign sends one template per contact, skips DNC, waits outside 9-21 IST; replies continue the campaign conversation", async () => {
    adapter = new MockWhatsAppAdapter();
    const s = await setup({ contacts: ["+919822222221", "+919822222222"] });
    await pool.query("insert into dnc_entries(tenant_id,phone) values ($1,'+919822222222')", [s.t]);
    const camp = (await pool.query("insert into campaigns(tenant_id,agent_id,agent_version,list_id,name,status,channel,days) values ($1,$2,1,$3,'WA','running','whatsapp','{0,1,2,3,4,5,6}') returning id", [s.t, s.agent, s.list])).rows[0].id;
    await pool.query("insert into whatsapp_campaigns(campaign_id,tenant_id,template_id,variables) values ($1,$2,$3,'[\"contact_name\"]')", [camp, s.t, s.tpl]);
    await pool.query("insert into campaign_contacts(tenant_id,campaign_id,contact_id) select $1,$2,id from contacts where list_id=$3", [s.t, camp, s.list]);
    expect((await whatsappDispatchTick(pool, deps(new Date("2026-12-07T17:00:00Z")))).sent).toBe(0); // 22:30 IST
    const r = await whatsappDispatchTick(pool, deps());
    expect(r).toMatchObject({ sent: 1, skippedDnc: 1 });
    expect(adapter.outbox[0]).toMatchObject({ to: "+919822222221", type: "template", template: { name: "fee_reminder", language: "en", variables: ["P0"] } });
    expect((await whatsappDispatchTick(pool, deps())).sent).toBe(0); // never twice
    await processWhatsAppEvents(pool, inbound(s.pnid, "+919822222221", "ok", later(120)), deps(later(120)));
    const convs = (await pool.query("select id, campaign_id from conversations where tenant_id=$1", [s.t])).rows;
    expect(convs).toHaveLength(1); expect(convs[0].campaign_id).toBe(camp);
    expect(adapter.outbox).toHaveLength(2);
    // template-only sessions wait 24 h; replied ones close after 30 min and bill the template message too
    await runWhatsAppTick(pool, deps(later(200)));
    const u = (await pool.query("select amount_paise from usage_records where conversation_id=$1", [convs[0].id])).rows[0];
    expect(Number(u.amount_paise)).toBe(200); // 1 conversation + 1 template message (placeholder 100 + 100)
  });
  it("startWhatsAppTemplateConversation refuses DNC numbers and unapproved templates", async () => {
    adapter = new MockWhatsAppAdapter();
    const s = await setup();
    await pool.query("insert into dnc_entries(tenant_id,phone) values ($1,'+919833333333')", [s.t]);
    await expect(startWhatsAppTemplateConversation(pool, { tenantId: s.t, to: "+919833333333", templateName: "fee_reminder", language: "en", variables: ["A"] }, deps())).rejects.toMatchObject({ code: "dnc" });
    await pool.query("update whatsapp_templates set status='PENDING' where id=$1", [s.tpl]);
    await expect(startWhatsAppTemplateConversation(pool, { tenantId: s.t, to: "+919833333334", templateName: "fee_reminder", language: "en", variables: ["A"] }, deps())).rejects.toMatchObject({ code: "template_not_approved" });
    expect(adapter.outbox).toHaveLength(0);
  });
});
