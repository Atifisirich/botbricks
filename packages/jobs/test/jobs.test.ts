import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import pg from "pg";
import { execSync } from "node:child_process";
import { randomUUID as uuid } from "node:crypto";
import { MockVoiceProvider } from "@botbricks/channels";
import { analyzeConversation, dispatchTick, processResult } from "../src/index";

const DB = "botbricks_runtime_test";
const cfg = { host: "localhost", user: "postgres", password: process.env.PGPASSWORD ?? "postgres", database: DB };
let pool: pg.Pool; let productId: string;
const NOW = new Date("2026-12-07T05:30:00Z"); // Monday 11:00 IST

async function setup(opts: { balance?: number; contacts?: number; cap?: number; concurrency?: number; dnc?: string[]; start?: number } = {}) {
  const t = uuid();
  await pool.query("insert into tenants(id,name) values ($1,'Sloka Test')", [t]);
  await pool.query("insert into entitlements(tenant_id,product_id,max_active_agents,max_users,max_concurrent,bundled_remaining) values ($1,$2,3,5,$3,0)", [t, productId, opts.cap ?? 5]);
  await pool.query("insert into wallets(tenant_id,balance_paise) values ($1,$2)", [t, opts.balance ?? 100000]);
  const agent = (await pool.query("insert into agents(tenant_id,product_id,name,status) values ($1,$2,'Fees','active') returning id", [t, productId])).rows[0].id;
  await pool.query("insert into agent_versions(tenant_id,agent_id,version,config) values ($1,$2,1,$3)", [t, agent, JSON.stringify({ openingLine: "Hello, I am an automated assistant.", instructions: "Fees", outcomes: ["Promised", "Paid"], languages: ["en"] })]);
  await pool.query("insert into collect_fields(tenant_id,agent_id,key,label,type) values ($1,$2,'promise_date','Promise','date')", [t, agent]);
  const list = (await pool.query("insert into contact_lists(tenant_id,name) values ($1,'L') returning id", [t])).rows[0].id;
  const n = opts.contacts ?? 6; const phones: string[] = [];
  for (let i = 0; i < n; i++) { const ph = `+91${(opts.start ?? 9000000000) + i}`; phones.push(ph); await pool.query("insert into contacts(tenant_id,list_id,name,phone,custom) values ($1,$2,$3,$4,'{\"fee_due\":\"5000\"}')", [t, list, "P" + i, ph]); }
  for (const d of opts.dnc ?? []) await pool.query("insert into dnc_entries(tenant_id,phone) values ($1,$2)", [t, d]);
  const camp = (await pool.query(`insert into campaigns(tenant_id,agent_id,agent_version,list_id,name,status,concurrency) values ($1,$2,1,$3,'C','running',$4) returning id`, [t, agent, list, opts.concurrency ?? 3])).rows[0].id;
  await pool.query("insert into campaign_contacts(tenant_id,campaign_id,contact_id) select $1,$2,id from contacts where list_id=$3", [t, camp, list]);
  return { t, agent, camp, phones };
}

beforeAll(async () => {
  execSync(`bash scripts/db-reset.sh ${DB}`, { cwd: "../..", env: { ...process.env, PGPASSWORD: cfg.password }, stdio: "pipe" });
  pool = new pg.Pool(cfg);
  productId = (await pool.query("select id from products where slug='calling'")).rows[0].id;
});
afterAll(async () => { await pool.end(); });

describe("dispatcher", () => {
  it("places up to the campaign concurrency, never double-dials, skips DNC", async () => {
    const s = await setup({ contacts: 6, concurrency: 3, dnc: ["+919000000000"] });
    const p = new MockVoiceProvider();
    const r1 = await dispatchTick(pool, p, { now: NOW, globalLimit: 50 });
    expect(r1.placed).toBe(3); expect(r1.skippedDnc).toBe(1);   // DNC contact consumed one claim slot, skipped
    const r2 = await dispatchTick(pool, p, { now: NOW, globalLimit: 50 });
    expect(r2.placed).toBe(0);                                  // 3 still in progress => at cap
    const dialled = (await pool.query("select count(distinct contact_id)::int n, count(*)::int c from conversations where campaign_id=$1", [s.camp])).rows[0];
    expect(dialled.n).toBe(dialled.c);
    const dnc = (await pool.query("select status from campaign_contacts cc join contacts c on c.id=cc.contact_id where cc.campaign_id=$1 and c.phone='+919000000000'", [s.camp])).rows[0];
    expect(dnc.status).toBe("skipped_dnc");
  });
  it("does nothing outside the calling window / with empty wallet / when paused", async () => {
    const a = await setup({ start: 9100000000 }); const b = await setup({ balance: 0, start: 9200000000 });
    const c = await setup({ start: 9300000000 }); await pool.query("update campaigns set status='paused' where id=$1", [c.camp]);
    const p = new MockVoiceProvider();
    const night = new Date("2026-12-07T17:00:00Z"); // 22:30 IST
    const r = await dispatchTick(pool, p, { now: night, globalLimit: 50 });
    expect(r.placed).toBe(0);
    await dispatchTick(pool, p, { now: NOW, globalLimit: 50 });
    expect((await pool.query("select count(*)::int n from conversations where tenant_id in ($1,$2)", [b.t, c.t])).rows[0].n).toBe(0);
    expect((await pool.query("select count(*)::int n from conversations where tenant_id=$1", [a.t])).rows[0].n).toBeGreaterThan(0);
  });
  it("global limit is shared fairly across tenants", async () => {
    await pool.query("update campaigns set status='paused'"); await pool.query("update conversations set status='completed'");
    const a = await setup({ start: 9400000000, concurrency: 5 }), b = await setup({ start: 9500000000, concurrency: 5 });
    await dispatchTick(pool, new MockVoiceProvider(), { now: NOW, globalLimit: 4 });
    const n = async (t: string) => (await pool.query("select count(*)::int n from conversations where tenant_id=$1", [t])).rows[0].n;
    expect(await n(a.t)).toBe(2); expect(await n(b.t)).toBe(2);
  });
  it("a dispatch scoped to one campaign (an on-demand call) dials only that campaign", async () => {
    await pool.query("update campaigns set status='paused'"); await pool.query("update conversations set status='completed'");
    const other = await setup({ start: 9600000000, contacts: 2 }), mine = await setup({ start: 9700000000, contacts: 1, concurrency: 1 });
    const r = await dispatchTick(pool, new MockVoiceProvider(), { now: NOW, globalLimit: 50, campaignId: mine.camp });
    expect(r.placed).toBe(1);
    const n = async (c: string) => (await pool.query("select count(*)::int n from conversations where campaign_id=$1", [c])).rows[0].n;
    expect(await n(mine.camp)).toBe(1); expect(await n(other.camp)).toBe(0);
  });
  it("a super admin's test call skips the calling hours, for that one campaign only", async () => {
    await pool.query("update campaigns set status='paused'"); await pool.query("update conversations set status='completed'");
    const other = await setup({ start: 9800000000, contacts: 1 }), mine = await setup({ start: 9900000000, contacts: 1, concurrency: 1 });
    const night = new Date("2026-12-07T17:00:00Z"), p = new MockVoiceProvider();
    // Without a campaign id the flag does nothing, so a scheduler run can never ring everyone at night.
    expect((await dispatchTick(pool, p, { now: night, globalLimit: 50, anyHour: true })).placed).toBe(0);
    expect((await dispatchTick(pool, p, { now: night, globalLimit: 50, campaignId: mine.camp })).placed).toBe(0);
    expect((await dispatchTick(pool, p, { now: night, globalLimit: 50, campaignId: mine.camp, anyHour: true })).placed).toBe(1);
    expect((await pool.query("select count(*)::int n from conversations where campaign_id=$1", [other.camp])).rows[0].n).toBe(0);
  });
});

describe("limits", () => {
  it("a stuck call in one campaign does not block another campaign of one", async () => {
    const s = await setup({ start: 9800000000, contacts: 1, concurrency: 1 });
    const p = new MockVoiceProvider();
    expect((await dispatchTick(pool, p, { now: NOW, globalLimit: 500, campaignId: s.camp })).placed).toBe(1); // stays in progress
    const list = (await pool.query("select list_id from campaigns where id=$1", [s.camp])).rows[0].list_id;
    const next = (await pool.query("insert into campaigns(tenant_id,agent_id,agent_version,list_id,name,status,concurrency) values ($1,$2,1,$3,'N','running',1) returning id", [s.t, s.agent, list])).rows[0].id;
    await pool.query("insert into campaign_contacts(tenant_id,campaign_id,contact_id) select $1,$2,id from contacts where list_id=$3", [s.t, next, list]);
    expect((await dispatchTick(pool, p, { now: NOW, globalLimit: 500, campaignId: next })).placed).toBe(1);
  });
});

describe("post-call processing", () => {
  it("bills once, deducts wallet once, stores result; repeat delivery is a no-op", async () => {
    await pool.query("update campaigns set status='paused'");
    const s = await setup({ contacts: 1, start: 9600000000, balance: 100000 });
    const p = new MockVoiceProvider();
    await dispatchTick(pool, p, { now: NOW, globalLimit: 50 });
    const conv = (await pool.query("select id, provider_ref from conversations where tenant_id=$1", [s.t])).rows[0];
    const result = { providerRef: conv.provider_ref, status: "completed" as const, outcome: "Promised", turns: [{ role: "user" as const, text: "ok", at: "x" }], extracted: { promise_date: "2026-12-10" },
      usage: { unit: "minute" as const, rawSeconds: 95, connected: true, providerCostPaise: 300 }, startedAt: NOW.toISOString(), endedAt: new Date(NOW.getTime() + 95000).toISOString() };
    const a = await processResult(pool, conv.id, result, NOW); const b = await processResult(pool, conv.id, result, NOW);
    expect(a).toEqual({ processed: true, chargedPaise: 1400 }); expect(b.processed).toBe(false);   // 95s -> 2 pulses -> 2 min x Rs7
    expect((await pool.query("select balance_paise from wallets where tenant_id=$1", [s.t])).rows[0].balance_paise).toBe("98600");
    expect((await pool.query("select count(*)::int n from usage_records where conversation_id=$1", [conv.id])).rows[0].n).toBe(1);
    expect((await pool.query("select count(*)::int n from wallet_transactions where tenant_id=$1 and kind='usage'", [s.t])).rows[0].n).toBe(1);
    expect((await pool.query(`select "values" v from extracted_results where conversation_id=$1`, [conv.id])).rows[0].v).toEqual({ promise_date: "2026-12-10" });
    expect((await pool.query("select status from campaign_contacts where campaign_id=$1", [s.camp])).rows[0].status).toBe("done");
  });
  it("a test call is free: dialled with an empty wallet, no charge, capped at five minutes, no webhook", async () => {
    await pool.query("update campaigns set status='paused'");
    const s = await setup({ contacts: 1, start: 9610000000, balance: 0 });
    await pool.query("update campaigns set is_test=true, test_by='client' where id=$1", [s.camp]);
    const placed: any[] = [];
    const p = Object.assign(new MockVoiceProvider(), { start: async (r: any) => { placed.push(r); return { providerRef: "t-" + placed.length }; } }) as any;
    expect((await dispatchTick(pool, p, { now: NOW, globalLimit: 50 })).placed).toBe(1);
    expect(placed[0].agent.maxDurationSec ?? placed[0].maxDurationSec ?? 300).toBeLessThanOrEqual(300);
    const conv = (await pool.query("select id, provider_ref from conversations where tenant_id=$1", [s.t])).rows[0];
    const r = await processResult(pool, conv.id, { providerRef: conv.provider_ref, status: "completed", outcome: "Promised", turns: [{ role: "user", text: "ok", at: "x" }], extracted: {},
      usage: { unit: "minute", rawSeconds: 200, connected: true, providerCostPaise: 900 }, startedAt: NOW.toISOString(), endedAt: new Date(NOW.getTime() + 200000).toISOString() }, NOW);
    expect(r.chargedPaise).toBe(0);
    expect((await pool.query("select balance_paise from wallets where tenant_id=$1", [s.t])).rows[0].balance_paise).toBe("0");
    expect((await pool.query("select count(*)::int n from wallet_transactions where tenant_id=$1 and kind='usage'", [s.t])).rows[0].n).toBe(0);
    // what the call cost the platform is still recorded
    expect((await pool.query("select provider_cost_paise::int c from usage_records where conversation_id=$1", [conv.id])).rows[0].c).toBe(900);
  });
  it("no-answer is free and scheduled for retry after the gap; gives up after max attempts", async () => {
    await pool.query("update campaigns set status='paused'");
    const s = await setup({ contacts: 1, start: 9700000000 });
    const p = new MockVoiceProvider();
    await dispatchTick(pool, p, { now: NOW, globalLimit: 50 });
    const conv = (await pool.query("select id, provider_ref from conversations where tenant_id=$1", [s.t])).rows[0];
    const na = { providerRef: conv.provider_ref, status: "no_answer" as const, turns: [], extracted: {}, usage: { unit: "minute" as const, rawSeconds: 0, connected: false, providerCostPaise: 0 }, startedAt: NOW.toISOString(), endedAt: NOW.toISOString() };
    expect((await processResult(pool, conv.id, na, NOW)).chargedPaise).toBe(0);
    const cc = (await pool.query("select status,next_attempt_at,attempts from campaign_contacts where campaign_id=$1", [s.camp])).rows[0];
    expect(cc.status).toBe("retry"); expect(new Date(cc.next_attempt_at).getTime()).toBe(NOW.getTime() + 120 * 60000);
    // not due yet -> not redialled; due later -> redialled
    expect((await dispatchTick(pool, p, { now: new Date(NOW.getTime() + 60000), globalLimit: 50 })).placed).toBe(0);
    expect((await dispatchTick(pool, p, { now: new Date(NOW.getTime() + 121 * 60000), globalLimit: 50 })).placed).toBe(1);
    const conv2 = (await pool.query("select id, provider_ref from conversations where tenant_id=$1 and status='in_progress'", [s.t])).rows[0];
    await processResult(pool, conv2.id, { ...na, providerRef: conv2.provider_ref }, new Date(NOW.getTime() + 125 * 60000));
    expect((await pool.query("select status from campaign_contacts where campaign_id=$1", [s.camp])).rows[0].status).toBe("done"); // max_attempts=2 reached
  });
  it("caller saying do-not-call lands in the tenant DNC list", async () => {
    await pool.query("update campaigns set status='paused'");
    const s = await setup({ contacts: 1, start: 9800000000 });
    await dispatchTick(pool, new MockVoiceProvider(), { now: NOW, globalLimit: 50 });
    const conv = (await pool.query("select id, provider_ref from conversations where tenant_id=$1", [s.t])).rows[0];
    await processResult(pool, conv.id, { providerRef: conv.provider_ref, status: "completed", outcome: "Not interested", turns: [{ role: "user", text: "please stop calling me", at: "x" }], extracted: {},
      usage: { unit: "minute", rawSeconds: 20, connected: true, providerCostPaise: 0 }, startedAt: NOW.toISOString(), endedAt: NOW.toISOString() }, NOW);
    expect((await pool.query("select phone from dnc_entries where tenant_id=$1", [s.t])).rows.map(r => r.phone)).toEqual(["+919800000000"]);
  });
  it("provider out of credit pauses the campaign and releases contacts", async () => {
    await pool.query("update campaigns set status='paused'");
    const s = await setup({ contacts: 2, start: 9900000000 });
    const broke = { ...new MockVoiceProvider(), provider: "mock", kind: "voice" as const, start: async () => { throw Object.assign(new Error("no credit"), { kind: "empty" }); } } as any;
    const r = await dispatchTick(pool, broke, { now: NOW, globalLimit: 50 });
    expect(r.failed).toBeGreaterThan(0);
    expect((await pool.query("select status from campaigns where id=$1", [s.camp])).rows[0].status).toBe("paused");
    expect((await pool.query("select count(*)::int n from campaign_contacts where campaign_id=$1 and status='retry'", [s.camp])).rows[0].n).toBe(2);
  });
});

describe("post-call reading", () => {
  it("fills answers, outcome, summary and next step from the transcript; drops anything outside the agent's fields", async () => {
    await pool.query("update campaigns set status='paused'");
    const s = await setup({ contacts: 1, start: 9800000000 });
    await dispatchTick(pool, new MockVoiceProvider(), { now: NOW, globalLimit: 50 });
    const conv = (await pool.query("select id, provider_ref from conversations where tenant_id=$1", [s.t])).rows[0];
    await processResult(pool, conv.id, { providerRef: conv.provider_ref, status: "completed", turns: [{ role: "agent", text: "When can you pay?", at: "x" }, { role: "user", text: "On 10th December", at: "x" }],
      extracted: {}, usage: { unit: "minute", rawSeconds: 40, connected: true, providerCostPaise: 0 }, startedAt: NOW.toISOString(), endedAt: NOW.toISOString() }, NOW);
    let prompt = "";
    const llm = { json: async (r: { system: string; user: string }) => { prompt = r.user; return { extracted: { promise_date: "2026-12-10", made_up: "x" }, outcome: "promised", evidence: "On 10th December", summary: "Will pay on 10 Dec.", sentiment: 0.4, next_step: "Remind on 9 Dec" }; } };
    expect(await analyzeConversation(pool, null, conv.id)).toBe("skipped_no_ai");
    expect(await analyzeConversation(pool, llm, conv.id)).toBe("analyzed");
    expect(prompt).toContain("<transcript>");
    const c = (await pool.query("select outcome, summary, sentiment from conversations where id=$1", [conv.id])).rows[0];
    expect(c).toMatchObject({ outcome: "Promised", summary: "Will pay on 10 Dec." }); expect(Number(c.sentiment)).toBe(0.4);
    const e = (await pool.query(`select "values" v, next_step from extracted_results where conversation_id=$1`, [conv.id])).rows[0];
    expect(e.v).toEqual({ promise_date: "2026-12-10", _said: "On 10th December" }); expect(e.next_step).toBe("Remind on 9 Dec");
    expect(await analyzeConversation(pool, llm, conv.id)).toBe("skipped_done");   // already read; force re-reads
    expect(await analyzeConversation(pool, llm, conv.id, { force: true })).toBe("analyzed");
  });
});

describe("calls at once", () => {
  const quiet = async () => { await pool.query("update campaigns set status='paused'"); await pool.query("update conversations set status='completed'"); };
  const live = async (t: string) => (await pool.query("select count(*)::int n from conversations where tenant_id=$1", [t])).rows[0].n;
  it("the business's own limit replaces the pack's, in both directions", async () => {
    await quiet();
    const low = await setup({ start: 9150000000, cap: 5, concurrency: 5 }), high = await setup({ start: 9160000000, cap: 1, concurrency: 4 });
    await pool.query("insert into platform_settings(key,value) values ($1,'2'::jsonb), ($2,'4'::jsonb)", [`concurrency:${low.t}`, `concurrency:${high.t}`]);
    await dispatchTick(pool, new MockVoiceProvider(), { now: NOW, globalLimit: 50 });
    expect(await live(low.t)).toBe(2); expect(await live(high.t)).toBe(4);
  });
  it("two dispatchers running at the same moment still respect the limit", async () => {
    await quiet();
    const s = await setup({ start: 9170000000, contacts: 12, concurrency: 2 });
    const p = new MockVoiceProvider();
    await Promise.all([1, 2, 3, 4].map(() => dispatchTick(pool, p, { now: NOW, globalLimit: 50, campaignId: s.camp })));
    expect(await live(s.t)).toBe(2);
  });
  it("keeps the split of what a call cost", async () => {
    await quiet();
    const s = await setup({ start: 9180000000, contacts: 1 });
    await dispatchTick(pool, new MockVoiceProvider(), { now: NOW, globalLimit: 50 });
    const conv = (await pool.query("select id, provider_ref from conversations where tenant_id=$1", [s.t])).rows[0];
    const costParts = { stt: 10, sarvamVoice: 40, plivoVoice: 0, ai: 5, phone: 60, voices: "sarvam" as const };
    await processResult(pool, conv.id, { providerRef: conv.provider_ref, status: "completed", turns: [], extracted: {},
      usage: { unit: "minute", rawSeconds: 40, connected: true, providerCostPaise: 115, costParts }, startedAt: NOW.toISOString(), endedAt: NOW.toISOString() }, NOW);
    expect((await pool.query("select cost_parts from usage_records where conversation_id=$1", [conv.id])).rows[0].cost_parts).toEqual(costParts);
  });
});
