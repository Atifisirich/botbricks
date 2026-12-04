import { describe, it, expect, beforeAll, afterAll } from "vitest";
import pg from "pg";
import { execSync } from "node:child_process";
import { createHmac, randomUUID as uuid } from "node:crypto";
import { MockVoiceProvider, type ConversationResult } from "@botbricks/channels";
import {
  ConsoleMailer, MAX_ATTEMPTS, checkDeliveryTarget, completeFinishedCampaigns, deliverDueWebhooks, dispatchTick, enqueueWebhookEvent, failStaleConversations,
  handleInboundCall, ingestVoiceEvent, isPublicIp, parseSarvamInbound, purgeExpiredData, runDaily, runTick, settleMockCalls,
} from "../src/index";

const DB = "botbricks_runtime_test2";
const cfg = { host: "localhost", user: "postgres", password: process.env.PGPASSWORD ?? "postgres", database: DB };
let pool: pg.Pool; let productId: string;
const NOW = new Date("2026-12-07T05:30:00Z"); // Monday 11:00 IST

async function setup(o: { balance?: number; contacts?: number; start?: number; hook?: boolean; retention?: number } = {}) {
  const t = uuid();
  await pool.query("insert into tenants(id,name,billing_email,retention_days) values ($1,'Sloka',$2,$3)", [t, `b-${t.slice(0, 6)}@example.com`, o.retention ?? null]);
  await pool.query("insert into entitlements(tenant_id,product_id,max_active_agents,max_users,max_concurrent,bundled_remaining) values ($1,$2,3,5,5,0)", [t, productId]);
  await pool.query("insert into wallets(tenant_id,balance_paise) values ($1,$2)", [t, o.balance ?? 100000]);
  const agent = (await pool.query("insert into agents(tenant_id,product_id,name,status) values ($1,$2,'Fees','active') returning id", [t, productId])).rows[0].id;
  await pool.query("insert into agent_versions(tenant_id,agent_id,version,config) values ($1,$2,1,$3)", [t, agent, JSON.stringify({ openingLine: "Hello", instructions: "x", outcomes: ["Paid"], languages: ["en"] })]);
  const list = (await pool.query("insert into contact_lists(tenant_id,name) values ($1,'L') returning id", [t])).rows[0].id;
  for (let i = 0; i < (o.contacts ?? 2); i++) await pool.query("insert into contacts(tenant_id,list_id,name,phone) values ($1,$2,$3,$4)", [t, list, "P" + i, `+91${(o.start ?? 9400000000) + i}`]);
  const camp = (await pool.query("insert into campaigns(tenant_id,agent_id,agent_version,list_id,name,status,concurrency,max_attempts) values ($1,$2,1,$3,'C','running',5,1) returning id", [t, agent, list])).rows[0].id;
  await pool.query("insert into campaign_contacts(tenant_id,campaign_id,contact_id) select $1,$2,id from contacts where list_id=$3", [t, camp, list]);
  let hook: string | undefined;
  if (o.hook) hook = (await pool.query("insert into webhooks(tenant_id,url,secret,events) values ($1,'https://hooks.example.com/x','whsec_test','{conversation.completed,campaign.completed}') returning id", [t])).rows[0].id;
  return { t, agent, camp, list, hook };
}
const okResult = (ref: string, over: Partial<ConversationResult> = {}): ConversationResult => ({ providerRef: ref, status: "completed", turns: [{ role: "user", text: "yes", at: "t" }], extracted: { a: 1 }, outcome: "Paid",
  usage: { unit: "minute", rawSeconds: 61, connected: true, providerCostPaise: 0 }, startedAt: NOW.toISOString(), endedAt: NOW.toISOString(), ...over });

beforeAll(async () => {
  execSync(`bash scripts/db-reset.sh ${DB}`, { cwd: "../..", env: { ...process.env, PGPASSWORD: cfg.password }, stdio: "pipe" });
  pool = new pg.Pool(cfg);
  productId = (await pool.query("select id from products where slug='calling'")).rows[0].id;
});
afterAll(async () => { await pool.end(); });

describe("ingest + outbound webhooks", () => {
  it("processes once, queues one conversation.completed + one campaign.completed, duplicates are acknowledged", async () => {
    const s = await setup({ contacts: 1, hook: true });
    await dispatchTick(pool, new MockVoiceProvider(), { now: NOW, globalLimit: 50 });
    const conv = (await pool.query("select id from conversations where campaign_id=$1", [s.camp])).rows[0].id;
    const ev = { conversationId: conv, provider: "mock", eventId: "e1", type: "call.ended" as const, result: okResult("r1") };
    const a = await ingestVoiceEvent(pool, ev, NOW); const b = await ingestVoiceEvent(pool, ev, NOW);
    expect(a.status).toBe("processed"); expect(b.status).toBe("duplicate");
    expect((await pool.query("select count(*)::int n from usage_records where conversation_id=$1", [conv])).rows[0].n).toBe(1);
    const d = (await pool.query("select event from webhook_deliveries where tenant_id=$1 order by event", [s.t])).rows.map(r => r.event);
    expect(d).toEqual(["campaign.completed", "conversation.completed"]);
    expect((await pool.query("select status from campaigns where id=$1", [s.camp])).rows[0].status).toBe("completed");
    expect((await ingestVoiceEvent(pool, { ...ev, conversationId: uuid() }, NOW)).status).toBe("unknown");
    expect((await ingestVoiceEvent(pool, { ...ev, provider: "sarvam" }, NOW)).status).toBe("unknown"); // provider mismatch (conversation belongs to mock)
  });
  it("doNotContact adds the number to the tenant DNC list", async () => {
    const s = await setup({ contacts: 1, start: 9410000000 });
    await dispatchTick(pool, new MockVoiceProvider(), { now: NOW, globalLimit: 50 });
    const conv = (await pool.query("select id from conversations where campaign_id=$1", [s.camp])).rows[0].id;
    await ingestVoiceEvent(pool, { conversationId: conv, provider: "mock", eventId: "e", type: "call.ended", result: okResult("r"), doNotContact: true }, NOW);
    expect((await pool.query("select count(*)::int n from dnc_entries where tenant_id=$1 and phone='+919410000000'", [s.t])).rows[0].n).toBe(1);
  });
  it("delivers with a valid HMAC signature, retries with backoff, gives up after the last attempt, never calls private hosts", async () => {
    const s = await setup({ contacts: 1, hook: true, start: 9420000000 });
    await enqueueWebhookEvent(pool, s.t, "conversation.completed", "c1", { x: 1 }, NOW);
    await enqueueWebhookEvent(pool, s.t, "conversation.completed", "c1", { x: 1 }, NOW); // idempotent
    expect((await pool.query("select count(*)::int n from webhook_deliveries where tenant_id=$1", [s.t])).rows[0].n).toBe(1);
    const resolveHost = async () => ["93.184.216.34"];
    let seen: { url: string; init: RequestInit } | null = null;
    const bad = (async () => new Response("no", { status: 500 })) as typeof fetch;
    const row = async () => (await pool.query("select status, attempts, next_attempt_at from webhook_deliveries where tenant_id=$1", [s.t])).rows[0];
    await deliverDueWebhooks(pool, { now: NOW, fetchImpl: bad, resolveHost });
    expect(await row()).toMatchObject({ status: "pending", attempts: 1 });
    expect(+(await row()).next_attempt_at).toBe(NOW.getTime() + 60000); // 1 minute backoff
    await deliverDueWebhooks(pool, { now: NOW, fetchImpl: bad, resolveHost });
    expect((await row()).attempts).toBe(1); // not due yet
    const later = new Date(NOW.getTime() + 2 * 60000);
    await pool.query("update webhook_deliveries set next_attempt_at=$2 where tenant_id=$1", [s.t, NOW]);
    const good = (async (url: string, init: RequestInit) => { seen = { url, init }; return new Response("ok", { status: 200 }); }) as unknown as typeof fetch;
    await deliverDueWebhooks(pool, { now: later, fetchImpl: good, resolveHost });
    expect((await row()).status).toBe("delivered");
    const h = seen!.init.headers as Record<string, string>, body = seen!.init.body as string;
    expect(h["x-botbricks-signature"]).toBe("sha256=" + createHmac("sha256", "whsec_test").update(`${h["x-botbricks-timestamp"]}.${body}`).digest("hex"));
    expect(seen!.init.redirect).toBe("manual");
    // exhausted
    await pool.query("update webhook_deliveries set status='pending', attempts=$2, next_attempt_at=$1 where tenant_id=$3", [NOW, MAX_ATTEMPTS - 1, s.t]);
    await deliverDueWebhooks(pool, { now: NOW, fetchImpl: bad, resolveHost });
    expect((await row()).status).toBe("failed");
    // private resolution is blocked without any request
    await pool.query("update webhook_deliveries set status='pending', attempts=0, next_attempt_at=$1 where tenant_id=$2", [NOW, s.t]);
    let called = false;
    await deliverDueWebhooks(pool, { now: NOW, fetchImpl: (async () => { called = true; return new Response("", { status: 200 }); }) as typeof fetch, resolveHost: async () => ["10.0.0.5"] });
    expect((await row()).status).toBe("failed"); expect(called).toBe(false);
  });
  it("SSRF helpers", async () => {
    for (const ip of ["127.0.0.1", "10.1.1.1", "169.254.169.254", "192.168.0.1", "172.16.0.1", "::1", "fd00::1", "::ffff:10.0.0.1", "100.64.0.1"]) expect(isPublicIp(ip)).toBe(false);
    expect(isPublicIp("93.184.216.34")).toBe(true);
    expect(await checkDeliveryTarget("http://example.com/x", async () => ["93.184.216.34"])).toMatch(/https/);
    expect(await checkDeliveryTarget("https://example.com/x", async () => ["93.184.216.34", "127.0.0.1"])).toMatch(/private/);
    expect(await checkDeliveryTarget("https://example.com/x", async () => ["93.184.216.34"])).toBeNull();
  });
});

describe("tick", () => {
  it("fails stale in-progress conversations (no charge), frees the contact, completes the campaign", async () => {
    const s = await setup({ contacts: 1, start: 9430000000, hook: true });
    await dispatchTick(pool, new MockVoiceProvider(), { now: NOW, globalLimit: 50 });
    const later = new Date(NOW.getTime() + 31 * 60000);
    expect((await pool.query("select status from conversations where campaign_id=$1", [s.camp])).rows[0].status).toBe("in_progress");
    await failStaleConversations(pool, new Date(NOW.getTime() + 10 * 60000));
    expect((await pool.query("select status from conversations where campaign_id=$1", [s.camp])).rows[0].status).toBe("in_progress");
    expect(await failStaleConversations(pool, later)).toBeGreaterThanOrEqual(1);
    const c = (await pool.query("select status, processed_at from conversations where campaign_id=$1", [s.camp])).rows[0];
    expect(c.status).toBe("failed"); expect(c.processed_at).not.toBeNull();
    expect((await pool.query("select count(*)::int n from wallet_transactions where tenant_id=$1", [s.t])).rows[0].n).toBe(0);
    expect((await pool.query("select balance_paise from wallets where tenant_id=$1", [s.t])).rows[0].balance_paise).toBe("100000");
    expect((await pool.query("select status from campaigns where id=$1", [s.camp])).rows[0].status).toBe("completed");
  });
  it("mock mode: runTick dispatches, settles and completes the campaign; completion is flagged once", async () => {
    const s = await setup({ contacts: 2, start: 9440000000, hook: true });
    const r = await runTick(pool, new MockVoiceProvider(), { now: NOW, globalLimit: 50, settleMock: true, fetchImpl: (async () => new Response("", { status: 200 })) as typeof fetch });
    expect(r.placed).toBe(2); expect(r.mockSettled).toBe(2);
    expect((await pool.query("select status from campaigns where id=$1", [s.camp])).rows[0].status).toBe("completed");
    expect((await pool.query("select count(*)::int n from webhook_deliveries where tenant_id=$1 and event='campaign.completed'", [s.t])).rows[0].n).toBe(1);
    expect((await pool.query("select count(*)::int n from webhook_deliveries where tenant_id=$1 and event='campaign.completed'", [s.t])).rows[0].n).toBe(1);
    await completeFinishedCampaigns(pool, NOW); await settleMockCalls(pool, NOW);
  });
  it("refuses to dispatch below the Rs 5 wallet floor", async () => {
    const s = await setup({ contacts: 1, start: 9450000000, balance: 499 });
    expect((await dispatchTick(pool, new MockVoiceProvider(), { now: NOW, globalLimit: 50 })).placed).toBe(0);
    await pool.query("update wallets set balance_paise=500 where tenant_id=$1", [s.t]);
    expect((await dispatchTick(pool, new MockVoiceProvider(), { now: NOW, globalLimit: 50 })).placed).toBeGreaterThanOrEqual(1);
  });
  it("ends_on in the past completes a running campaign", async () => {
    const s = await setup({ contacts: 1, start: 9460000000 });
    await pool.query("update campaigns set ends_on='2026-12-01' where id=$1", [s.camp]);
    expect(await completeFinishedCampaigns(pool, NOW)).toBeGreaterThanOrEqual(1);
    expect((await pool.query("select status from campaigns where id=$1", [s.camp])).rows[0].status).toBe("completed");
  });
});

describe("inbound", () => {
  it("maps the called number to its agent, creates one inbound conversation, processes the end event once", async () => {
    const s = await setup({ contacts: 1, start: 9470000000 });
    await pool.query("insert into phone_numbers(tenant_id,e164,provider,agent_id,direction) values ($1,'+918012345678','sarvam',$2,'both')", [s.t, s.agent]);
    const start = parseSarvamInbound(JSON.stringify({ attempt_id: "in-1", agent_phone_number: "+918012345678", user_phone_number: "+919470000000" }));
    const r1 = await handleInboundCall(pool, start, NOW);
    expect(r1.status).toBe("created");
    const end = parseSarvamInbound(JSON.stringify({ attempt_id: "in-1", agent_phone_number: "+918012345678", user_phone_number: "+919470000000", status: "connected", duration: 75, interaction_transcript: [{ role: "user", text: "hi" }] }), NOW);
    expect((await handleInboundCall(pool, end, NOW)).status).toBe("processed");
    expect((await handleInboundCall(pool, end, NOW)).status).toBe("duplicate");
    const c = (await pool.query("select direction, status, contact_id from conversations where provider='sarvam' and provider_ref='in-1'")).rows;
    expect(c).toHaveLength(1); expect(c[0].direction).toBe("inbound"); expect(c[0].status).toBe("completed"); expect(c[0].contact_id).not.toBeNull();
    expect((await pool.query("select count(*)::int n from usage_records where tenant_id=$1", [s.t])).rows[0].n).toBe(1);
    const unknown = await handleInboundCall(pool, { ...end, providerRef: "in-2", called: "+918099999999" }, NOW);
    expect(unknown.status).toBe("no_agent");
  });
});

describe("retention + daily", () => {
  it("purges transcripts/recordings/summaries past retention, keeps billing + results, audits once", async () => {
    const s = await setup({ contacts: 1, start: 9480000000, retention: 30 });
    await dispatchTick(pool, new MockVoiceProvider(), { now: NOW, globalLimit: 50 });
    const conv = (await pool.query("select id from conversations where campaign_id=$1", [s.camp])).rows[0].id;
    await ingestVoiceEvent(pool, { conversationId: conv, provider: "mock", eventId: "e", type: "call.ended", result: okResult("r", { summary: "pii", recordingUrl: "https://x.example/r.wav" }) }, NOW);
    await pool.query("update conversations set created_at=$2 where id=$1", [conv, new Date(NOW.getTime() - 40 * 86400000)]);
    const r = await purgeExpiredData(pool, NOW, null);
    expect(r.transcripts).toBeGreaterThanOrEqual(1);
    const c = (await pool.query("select recording_path, summary from conversations where id=$1", [conv])).rows[0];
    expect(c.recording_path).toBeNull(); expect(c.summary).toBeNull();
    expect((await pool.query("select count(*)::int n from transcripts where conversation_id=$1", [conv])).rows[0].n).toBe(0);
    expect((await pool.query("select count(*)::int n from usage_records where conversation_id=$1", [conv])).rows[0].n).toBe(1);
    expect((await pool.query("select count(*)::int n from extracted_results where conversation_id=$1", [conv])).rows[0].n).toBe(1);
    expect((await pool.query("select count(*)::int n from audit_logs where tenant_id=$1 and action='retention.purge'", [s.t])).rows[0].n).toBe(1);
    await purgeExpiredData(pool, NOW, null);
    expect((await pool.query("select count(*)::int n from audit_logs where tenant_id=$1 and action='retention.purge'", [s.t])).rows[0].n).toBe(1);
  });
  it("daily: low-balance alert once per cycle, renewal reminder once, safe to run twice", async () => {
    const s = await setup({ contacts: 1, start: 9490000000, balance: 100 });
    const packId = (await pool.query("select id from packs where product_id=$1 limit 1", [productId])).rows[0]?.id;
    if (packId) await pool.query("insert into tenant_subscriptions(tenant_id,product_id,pack_id,starts_at,ends_at) values ($1,$2,$3,$4,$5)", [s.t, productId, packId, new Date(NOW.getTime() - 300 * 86400000), new Date(NOW.getTime() + 6 * 86400000)]);
    const mailer = new ConsoleMailer(() => {}, true);
    const d1 = await runDaily(pool, { now: NOW, mailer, storage: null });
    const d2 = await runDaily(pool, { now: NOW, mailer, storage: null });
    expect(d1.errors).toEqual([]);
    expect(d1.lowBalanceAlerts).toBeGreaterThanOrEqual(1); expect(d2.lowBalanceAlerts).toBe(0);
    const mine = mailer.sent.filter(m => m.to.some(x => x.startsWith(`b-${s.t.slice(0, 6)}`)));
    expect(mine.filter(m => /low/i.test(m.subject))).toHaveLength(1);
    if (packId) expect(mine.filter(m => /renews in/.test(m.subject))).toHaveLength(1);
  });
});
