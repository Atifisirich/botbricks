import { describe, it, expect, beforeAll, afterAll } from "vitest";
import pg from "pg";
import { execSync } from "node:child_process";
import { randomUUID as uuid } from "node:crypto";
import { RecordingWhatsAppSender } from "@botbricks/workflows";
import {
  ConsoleMailer, emitConversationCompleted, emitWorkflowEvent, enqueueContactAddedRuns, enqueueScheduledRuns, runDueWorkflowRuns, startManualRun, type Mailer,
} from "../src/index";

/** Real-Postgres integration tests for the workflow runner (needs psql + Postgres 16 like the other suites). */
const DB = "botbricks_workflows_test";
const cfg = { host: "localhost", user: "postgres", password: process.env.PGPASSWORD ?? "postgres", database: DB };
const env = { WORKFLOWS_ENABLED: "on" };
let pool: pg.Pool; let calling: string; let workflowsProduct: string;
const NOW = new Date("2026-12-07T05:30:00Z"); // Monday 11:00 IST
const NIGHT = new Date("2026-12-07T17:00:00Z"); // Monday 22:30 IST
const at = (d: Date, mins: number) => new Date(d.getTime() + mins * 60000);

async function setup(o: { entitled?: boolean; balance?: number } = {}) {
  const t = uuid();
  await pool.query("insert into tenants(id,name) values ($1,'Sloka')", [t]);
  await pool.query("insert into entitlements(tenant_id,product_id,max_active_agents,max_users,max_concurrent) values ($1,$2,3,5,5)", [t, calling]);
  if (o.entitled !== false) await pool.query("insert into entitlements(tenant_id,product_id,max_active_agents,max_users,max_concurrent) values ($1,$2,0,5,0)", [t, workflowsProduct]);
  await pool.query("insert into wallets(tenant_id,balance_paise) values ($1,$2)", [t, o.balance ?? 100000]);
  const agent = (await pool.query("insert into agents(tenant_id,product_id,name,status) values ($1,$2,'Fees','active') returning id", [t, calling])).rows[0].id;
  await pool.query("insert into agent_versions(tenant_id,agent_id,version,config) values ($1,$2,1,'{}')", [t, agent]);
  const list = (await pool.query("insert into contact_lists(tenant_id,name) values ($1,'Parents') returning id", [t])).rows[0].id;
  const phone = `+919${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
  const contact = (await pool.query("insert into contacts(tenant_id,list_id,name,phone) values ($1,$2,'Ravi',$3) returning id", [t, list, phone])).rows[0].id;
  const conv = (await pool.query(`insert into conversations(tenant_id,product_id,channel,agent_id,agent_version,contact_id,status,outcome,processed_at)
    values ($1,$2,'voice',$3,1,$4,'completed','Promised to pay',now()) returning id`, [t, calling, agent, contact])).rows[0].id;
  await pool.query(`insert into extracted_results(tenant_id,conversation_id,agent_id,"values") values ($1,$2,$3,'{"will_pay":"Yes"}')`, [t, conv, agent]);
  const user = uuid();
  await pool.query("insert into memberships(tenant_id,user_id,role) values ($1,$2,'tenant_admin')", [t, user]);
  await pool.query("insert into profiles(user_id,email) values ($1,$2)", [user, `admin-${t.slice(0, 6)}@example.com`]);
  return { t, agent, list, contact, conv, phone, user };
}
async function publish(t: string, definition: unknown, cursor: Date | null = null) {
  const w = (await pool.query("insert into workflows(tenant_id,name,enabled,current_version,trigger_type,trigger_cursor) values ($1,'W',true,1,$2,$3) returning id",
    [t, (definition as { trigger: { type: string } }).trigger.type, cursor])).rows[0].id;
  await pool.query("insert into workflow_versions(tenant_id,workflow_id,version,definition) values ($1,$2,1,$3)", [t, w, JSON.stringify(definition)]);
  return w as string;
}
const deps = (over: Partial<{ mailer: Mailer; whatsapp: RecordingWhatsAppSender }> = {}) => ({ mailer: over.mailer ?? new ConsoleMailer(() => {}, true), whatsapp: over.whatsapp ?? new RecordingWhatsAppSender() });
const runOf = async (w: string) => (await pool.query("select * from workflow_runs where workflow_id=$1", [w])).rows;
const stepsOf = async (run: string) => (await pool.query("select step_id, status, message from workflow_run_steps where run_id=$1 order by created_at, seq", [run])).rows;

beforeAll(async () => {
  process.env.WORKFLOWS_ENABLED = "on";
  execSync(`bash scripts/db-reset.sh ${DB}`, { cwd: "../..", env: { ...process.env, PGPASSWORD: cfg.password }, stdio: "pipe" });
  pool = new pg.Pool(cfg);
  calling = (await pool.query("select id from products where slug='calling'")).rows[0].id;
  workflowsProduct = (await pool.query("select id from products where slug='workflows'")).rows[0].id;
});
afterAll(async () => { await pool.end(); });

const promiseToPay = { trigger: { type: "conversation.completed", fields: [{ field: "extracted.will_pay", op: "eq", value: "yes" }] },
  steps: [{ id: "wait", type: "wait", mode: "next_day_at", time: "09:00" }, { id: "wa", type: "whatsapp", templateName: "payment_link", variables: { "1": "{{contact.name}}" } }, { id: "tag", type: "tag", action: "add", tag: "promised" }] };

describe("events, dedupe and gating", () => {
  it("one run per workflow + conversation, however often the event is emitted", async () => {
    const s = await setup(); const w = await publish(s.t, promiseToPay);
    await emitConversationCompleted(pool, s.t, s.conv, { now: NOW, env });
    await emitConversationCompleted(pool, s.t, s.conv, { now: NOW, env });
    const runs = await runOf(w);
    expect(runs).toHaveLength(1);
    expect(runs[0].dedupe_key).toBe(`conversation.completed:${s.conv}`);
    expect(runs[0].contact_id).toBe(s.contact);
  });
  it("does nothing without the entitlement, when switched off, or when the trigger does not match", async () => {
    const a = await setup({ entitled: false }); const wa = await publish(a.t, promiseToPay);
    await emitConversationCompleted(pool, a.t, a.conv, { now: NOW, env });
    expect(await runOf(wa)).toHaveLength(0);
    const b = await setup(); const wb = await publish(b.t, promiseToPay);
    await emitConversationCompleted(pool, b.t, b.conv, { now: NOW, env: { WORKFLOWS_ENABLED: "off" } });
    expect(await runOf(wb)).toHaveLength(0);
    await pool.query(`update extracted_results set "values"='{"will_pay":"no"}' where conversation_id=$1`, [b.conv]);
    await emitConversationCompleted(pool, b.t, b.conv, { now: NOW, env });
    expect(await runOf(wb)).toHaveLength(0);
  });
  it("accepts generic events from other channels (gbp.review.received)", async () => {
    const s = await setup();
    const w = await publish(s.t, { trigger: { type: "gbp.review.received", maxRating: 2 }, steps: [{ id: "e", type: "email", to: "admins", subject: "Bad review: {{review.rating}} stars", message: "{{review.text}}" }] });
    await emitWorkflowEvent(pool, { tenantId: s.t, type: "gbp.review.received", subjectId: "rev-1", context: { eventType: "gbp.review.received", review: { rating: 1, text: "Slow" } } }, { now: NOW, env });
    await emitWorkflowEvent(pool, { tenantId: s.t, type: "gbp.review.received", subjectId: "rev-2", context: { eventType: "gbp.review.received", review: { rating: 5, text: "Great" } } }, { now: NOW, env });
    const mailer = new ConsoleMailer(() => {}, true);
    await runDueWorkflowRuns(pool, { ...deps({ mailer }), now: NOW });
    expect(mailer.sent.filter(m => m.subject.startsWith("Bad review"))).toHaveLength(1);
    expect(mailer.sent[0]!.subject).toBe("Bad review: 1 stars");
    expect((await runOf(w))[0].status).toBe("completed");
  });
});

describe("runner", () => {
  it("waits until the next morning IST, then sends, tags, completes and logs every step", async () => {
    const s = await setup(); const w = await publish(s.t, promiseToPay);
    await emitConversationCompleted(pool, s.t, s.conv, { now: NOW, env });
    const wa = new RecordingWhatsAppSender();
    await runDueWorkflowRuns(pool, { ...deps({ whatsapp: wa }), now: NOW });
    let run = (await runOf(w))[0];
    expect(run.status).toBe("waiting");
    expect(new Date(run.next_run_at).toISOString()).toBe("2026-12-08T03:30:00.000Z"); // Tue 09:00 IST
    const mine = () => wa.sent.filter(m => m.tenantId === s.t); // other tests' runs share the database and the tick
    await runDueWorkflowRuns(pool, { ...deps({ whatsapp: wa }), now: at(NOW, 60) });
    expect(mine()).toHaveLength(0);
    await runDueWorkflowRuns(pool, { ...deps({ whatsapp: wa }), now: new Date("2026-12-08T03:31:00Z") });
    run = (await runOf(w))[0];
    expect(run.status).toBe("completed");
    expect(mine()).toEqual([{ tenantId: s.t, to: s.phone, templateName: "payment_link", language: "en", variables: { "1": "Ravi" } }]);
    expect((await pool.query("select tags from contacts where id=$1", [s.contact])).rows[0].tags).toEqual(["promised"]);
    expect((await stepsOf(run.id)).map(x => `${x.step_id}:${x.status}`)).toEqual(["trigger:done", "wait:waiting", "wait:done", "wa:done", "tag:done", "run:done"]);
    // recorded (mock) WhatsApp is not metered
    expect((await pool.query("select count(*)::int n from usage_records where workflow_run_id=$1", [run.id])).rows[0].n).toBe(0);
    // finished runs are never executed again
    await runDueWorkflowRuns(pool, { ...deps({ whatsapp: wa }), now: new Date("2026-12-09T03:31:00Z") });
    expect(mine()).toHaveLength(1);
  });

  it("meters sending steps once per run into usage_records and the wallet (placeholder rate)", async () => {
    const s = await setup();
    const hook = (await pool.query("insert into webhooks(tenant_id,url,secret,events) values ($1,'https://hooks.example.com/x','whsec_t','{}') returning id", [s.t])).rows[0].id;
    const w = await publish(s.t, { trigger: { type: "conversation.completed" }, steps: [{ id: "h", type: "webhook", webhookId: hook }, { id: "m", type: "email", to: "admins", subject: "s", message: "m" }] });
    await emitConversationCompleted(pool, s.t, s.conv, { now: NOW, env });
    await runDueWorkflowRuns(pool, { ...deps(), now: NOW });
    const run = (await runOf(w))[0];
    expect(run.status).toBe("completed");
    const d = (await pool.query("select event, event_id, payload from webhook_deliveries where webhook_id=$1", [hook])).rows;
    expect(d).toHaveLength(1); expect(d[0].event).toBe("workflow.step"); expect(d[0].payload.data.extracted.will_pay).toBe("Yes");
    const u = (await pool.query("select unit, billed_units, amount_paise from usage_records where workflow_run_id=$1", [run.id])).rows;
    expect(u).toEqual([{ unit: "message", billed_units: "2", amount_paise: "50" }]);
    expect(Number((await pool.query("select balance_paise from wallets where tenant_id=$1", [s.t])).rows[0].balance_paise)).toBe(100000 - 50);
  });

  it("a sent WhatsApp step costs at least the WhatsApp per-template-message price", async () => {
    const s = await setup();
    const hook = (await pool.query("insert into webhooks(tenant_id,url,secret,events) values ($1,'https://hooks.example.com/y','whsec_t','{}') returning id", [s.t])).rows[0].id;
    const w = await publish(s.t, { trigger: { type: "conversation.completed" }, steps: [{ id: "wa", type: "whatsapp", templateName: "payment_link", variables: { "1": "{{contact.name}}" } }, { id: "h", type: "webhook", webhookId: hook }] });
    await emitConversationCompleted(pool, s.t, s.conv, { now: NOW, env });
    const live = { kind: "live" as const, sent: [] as unknown[], async send(m: unknown) { this.sent.push(m); return { status: "sent" as const, messageId: "wamid.test" }; } };
    await runDueWorkflowRuns(pool, { mailer: new ConsoleMailer(() => {}, true), whatsapp: live as never, now: NOW });
    const run = (await runOf(w))[0];
    expect(run.status).toBe("completed");
    // webhook at the workflow rate (25) + WhatsApp at the whatsapp rate card's message price (seed placeholder 100)
    const u = (await pool.query("select billed_units, amount_paise from usage_records where workflow_run_id=$1", [run.id])).rows;
    expect(u).toEqual([{ billed_units: "2", amount_paise: "125" }]);
  });

  it("retries a failing step with backoff, then fails the run", async () => {
    const s = await setup(); const w = await publish(s.t, { trigger: { type: "conversation.completed" }, steps: [{ id: "m", type: "email", to: "admins", subject: "s", message: "m" }] });
    await emitConversationCompleted(pool, s.t, s.conv, { now: NOW, env });
    const broken: Mailer = { send: async () => { throw new Error("SMTP down"); } };
    let t = NOW; const gaps: number[] = [];
    for (let i = 0; i < 5; i++) {
      await runDueWorkflowRuns(pool, { mailer: broken, whatsapp: new RecordingWhatsAppSender(), now: t });
      const r = (await runOf(w))[0];
      if (r.status === "failed") break;
      gaps.push((new Date(r.next_run_at).getTime() - t.getTime()) / 60000);
      t = new Date(r.next_run_at);
    }
    expect(gaps).toEqual([1, 5, 15, 60]);
    const r = (await runOf(w))[0];
    expect(r.status).toBe("failed");
    expect(r.last_error).toMatch(/SMTP down/);
    expect((await stepsOf(r.id)).filter(x => x.status === "retry")).toHaveLength(4);
  });

  it("call step: waits for the 9 am IST window, skips DNC numbers, and queues a one-contact campaign through the dispatcher", async () => {
    const s = await setup(); const w = await publish(s.t, { trigger: { type: "conversation.completed" }, steps: [{ id: "c", type: "call", agentId: s.agent }] });
    await emitConversationCompleted(pool, s.t, s.conv, { now: NIGHT, env });
    await runDueWorkflowRuns(pool, { ...deps(), now: NIGHT });
    let r = (await runOf(w))[0];
    expect(r.status).toBe("waiting");
    expect(new Date(r.next_run_at).toISOString()).toBe("2026-12-08T03:30:00.000Z");
    expect((await pool.query("select count(*)::int n from campaigns where tenant_id=$1", [s.t])).rows[0].n).toBe(0);
    await runDueWorkflowRuns(pool, { ...deps(), now: new Date("2026-12-08T03:30:00Z") });
    r = (await runOf(w))[0];
    expect(r.status).toBe("completed");
    const camp = (await pool.query("select c.status, c.window_start, c.window_end, c.max_attempts, cc.contact_id from campaigns c join campaign_contacts cc on cc.campaign_id=c.id where c.tenant_id=$1", [s.t])).rows;
    expect(camp).toEqual([{ status: "running", window_start: 9, window_end: 21, max_attempts: 1, contact_id: s.contact }]);

    const d = await setup(); await pool.query("insert into dnc_entries(tenant_id,phone) values ($1,$2)", [d.t, d.phone]);
    const wd = await publish(d.t, { trigger: { type: "conversation.completed" }, steps: [{ id: "c", type: "call", agentId: d.agent }] });
    await emitConversationCompleted(pool, d.t, d.conv, { now: NOW, env });
    await runDueWorkflowRuns(pool, { ...deps(), now: NOW });
    const rd = (await runOf(wd))[0];
    expect(rd.status).toBe("completed");
    expect((await stepsOf(rd.id)).find(x => x.step_id === "c")!.status).toBe("skipped");
    expect((await pool.query("select count(*)::int n from campaigns where tenant_id=$1", [d.t])).rows[0].n).toBe(0);
  });

  it("cancels in-flight runs when the workflow is switched off", async () => {
    const s = await setup(); const w = await publish(s.t, promiseToPay);
    await emitConversationCompleted(pool, s.t, s.conv, { now: NOW, env });
    await runDueWorkflowRuns(pool, { ...deps(), now: NOW });
    await pool.query("update workflows set enabled=false where id=$1", [w]);
    await runDueWorkflowRuns(pool, { ...deps(), now: new Date("2026-12-08T04:00:00Z") });
    expect((await runOf(w))[0].status).toBe("cancelled");
  });
});

describe("polled triggers and manual runs", () => {
  it("schedule fires once per slot after it was switched on", async () => {
    const s = await setup();
    const w = await publish(s.t, { trigger: { type: "schedule", frequency: "daily", time: "09:00" }, steps: [{ id: "e", type: "email", to: "admins", subject: "Daily", message: "Good morning" }] }, new Date("2026-12-06T00:00:00Z"));
    await enqueueScheduledRuns(pool, NOW); await enqueueScheduledRuns(pool, at(NOW, 5));
    expect(await runOf(w)).toHaveLength(1);
    expect((await runOf(w))[0].dedupe_key).toBe("schedule:2026-12-07T03:30:00.000Z");
  });
  it("contact.added starts runs only for contacts created after the cursor", async () => {
    const s = await setup();
    const w = await publish(s.t, { trigger: { type: "contact.added", listIds: [s.list] }, steps: [{ id: "t", type: "tag", action: "add", tag: "new" }] }, new Date("2026-01-01T00:00:00Z"));
    await pool.query("update workflows set trigger_cursor=now() where id=$1", [w]);
    await pool.query("insert into contacts(tenant_id,list_id,name,phone) values ($1,$2,'New','+919111111111')", [s.t, s.list]);
    const n1 = await enqueueContactAddedRuns(pool, new Date(Date.now() + 1000));
    const n2 = await enqueueContactAddedRuns(pool, new Date(Date.now() + 2000));
    expect(n1).toBe(1); expect(n2).toBe(0);
  });
  it("manual run for one contact", async () => {
    const s = await setup();
    const w = await publish(s.t, { trigger: { type: "manual" }, steps: [{ id: "t", type: "tag", action: "add", tag: "vip" }] });
    const id = await startManualRun(pool, { tenantId: s.t, workflowId: w, actorId: s.user, contactId: s.contact, now: NOW, env });
    await runDueWorkflowRuns(pool, { ...deps(), now: NOW });
    expect((await pool.query("select status from workflow_runs where id=$1", [id])).rows[0].status).toBe("completed");
    expect((await pool.query("select tags from contacts where id=$1", [s.contact])).rows[0].tags).toEqual(["vip"]);
    await expect(startManualRun(pool, { tenantId: uuid(), workflowId: w, actorId: s.user, now: NOW, env })).rejects.toThrow();
  });
});
