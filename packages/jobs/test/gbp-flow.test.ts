import { describe, it, expect, beforeAll, afterAll } from "vitest";
import pg from "pg";
import { execSync } from "node:child_process";
import { randomUUID as uuid } from "node:crypto";
import { MockGbpProvider, approvePost, approveReply, connectMock, createPost, editDraft, listReviews, refreshLocations, updateLocation, type GbpCtx } from "@botbricks/gbp";
import { gbpEventSink, gbpTick } from "../src/index";

/** End-to-end Google Business Profile flow on real Postgres with the mock provider (needs psql + local Postgres 16, like the other DB suites). */
const DB = "botbricks_gbp_test";
const cfg = { host: "localhost", user: "postgres", password: process.env.PGPASSWORD ?? "postgres", database: DB };
let pool: pg.Pool;
const NOW = new Date("2026-12-07T05:30:00Z");
const ENV = { GBP_ENABLED: "on", NODE_ENV: "test" };

async function tenant(o: { balance?: number; bundled?: number } = {}) {
  const t = uuid(), admin = uuid(), viewer = uuid();
  const gbp = (await pool.query("select id from products where slug='gbp'")).rows[0].id;
  const calling = (await pool.query("select id from products where slug='calling'")).rows[0].id;
  await pool.query("insert into tenants(id,name) values ($1,'Demo School')", [t]);
  await pool.query("insert into entitlements(tenant_id,product_id,max_active_agents,max_users,max_concurrent,bundled_remaining) values ($1,$2,3,5,1,$3)", [t, gbp, o.bundled ?? 0]);
  await pool.query("insert into wallets(tenant_id,balance_paise) values ($1,$2)", [t, o.balance ?? 100000]);
  const branch = (await pool.query("insert into branches(tenant_id,name) values ($1,'Main') returning id", [t])).rows[0].id;
  const agent = (await pool.query("insert into agents(tenant_id,product_id,name,status,branch_id) values ($1,$2,'Front desk','active',$3) returning id", [t, calling, branch])).rows[0].id;
  await pool.query("insert into agent_versions(tenant_id,agent_id,version,config) values ($1,$2,1,$3)", [t, agent, JSON.stringify({ instructions: "Be warm.", languages: ["en"], knowledge: ["Office open 9-4"] })]);
  const hook = (await pool.query("insert into webhooks(tenant_id,url,secret,events) values ($1,'https://hooks.example.com/x','whsec','{conversation.completed,gbp.review.received,gbp.post.published}') returning id", [t])).rows[0].id;
  const ctx: GbpCtx = { tenantId: t, userId: admin, role: "tenant_admin" };
  return { t, ctx, viewer: { ...ctx, userId: viewer, role: "viewer" as const }, branch, agent, gbp, hook };
}
const deps = (over: Record<string, unknown> = {}) => ({ env: ENV, now: () => NOW, llm: null, provider: new MockGbpProvider(() => NOW), events: gbpEventSink(pool, () => NOW), ...over });

beforeAll(async () => {
  execSync(`bash scripts/db-reset.sh ${DB}`, { cwd: "../..", env: { ...process.env, PGPASSWORD: cfg.password }, stdio: "pipe" });
  pool = new pg.Pool(cfg);
});
afterAll(async () => { await pool.end(); });

describe("GBP with the mock provider", () => {
  it("connect → map → sync creates conversations, extracted results and gbp.review.received; re-sync is idempotent", async () => {
    const s = await tenant();
    await connectMock(pool, s.ctx, ENV);
    expect(await refreshLocations(pool, s.ctx, deps())).toBe(2);
    const [loc] = (await pool.query("select id from gbp_locations where tenant_id=$1 and location_name='locations/mock-main'", [s.t])).rows;
    await updateLocation(pool, s.ctx, loc.id, { branchId: s.branch, agentId: s.agent, enabled: true, autoPublishPositive: false });
    const r1 = await gbpTick(pool, { now: NOW, deps: deps() });
    expect(r1.gbpReviewsCreated).toBe(7);
    const convs = (await pool.query("select channel, status, branch_id from conversations where tenant_id=$1", [s.t])).rows;
    expect(convs).toHaveLength(7); expect(convs.every(c => c.channel === "gbp" && c.status === "completed" && c.branch_id === s.branch)).toBe(true);
    const ex = (await pool.query(`select e."values" v from extracted_results e join gbp_reviews r on r.conversation_id=e.conversation_id where r.tenant_id=$1 and r.rating=1`, [s.t])).rows[0].v;
    expect(ex).toMatchObject({ rating: 1, sentiment: "negative", needs_follow_up: true });
    expect((await pool.query("select count(*)::int n from webhook_deliveries where tenant_id=$1 and event='gbp.review.received'", [s.t])).rows[0].n).toBe(7);
    // one mock review is already answered on Google: closed without a draft
    expect((await pool.query("select count(*)::int n from gbp_reviews where tenant_id=$1 and status='replied_externally'", [s.t])).rows[0].n).toBe(1);
    await pool.query("update gbp_locations set last_synced_at=null where tenant_id=$1", [s.t]);
    expect((await gbpTick(pool, { now: NOW, deps: deps() })).gbpReviewsCreated).toBe(0);
    expect((await pool.query("select count(*)::int n from conversations where tenant_id=$1", [s.t])).rows[0].n).toBe(7);
  });

  it("viewer cannot approve; admin edit + approve publishes, meters once, audits, emits conversation.completed", async () => {
    const s = await tenant({ balance: 100000, bundled: 0 });
    await connectMock(pool, s.ctx, ENV); await refreshLocations(pool, s.ctx, deps());
    const [loc] = (await pool.query("select id from gbp_locations where tenant_id=$1 and location_name='locations/mock-main'", [s.t])).rows;
    await updateLocation(pool, s.ctx, loc.id, { branchId: s.branch, agentId: s.agent, enabled: true, autoPublishPositive: false });
    await gbpTick(pool, { now: NOW, deps: deps() });
    const { rows } = await listReviews(pool, s.ctx, { status: "pending", rating: 2 });
    const rev = rows[0]!;
    await expect(approveReply(pool, s.viewer, rev.id, "hi", deps())).rejects.toThrow(/read-only/);
    await editDraft(pool, s.ctx, rev.id, "Sorry about the bus. Please call the office.");
    await approveReply(pool, s.ctx, rev.id, undefined, deps());
    const after = (await pool.query("select status, published_reply from gbp_reviews where id=$1", [rev.id])).rows[0];
    expect(after).toEqual({ status: "published", published_reply: "Sorry about the bus. Please call the office." });
    const usage = (await pool.query("select unit, billed_units, amount_paise from usage_records where tenant_id=$1 and product_id=$2", [s.t, s.gbp])).rows;
    expect(usage).toEqual([{ unit: "conversation", billed_units: "1", amount_paise: "200" }]);
    expect(Number((await pool.query("select balance_paise from wallets where tenant_id=$1", [s.t])).rows[0].balance_paise)).toBe(99800);
    await expect(approveReply(pool, s.ctx, rev.id, undefined, deps())).rejects.toThrow(/already answered/);
    const actions = (await pool.query("select action from audit_logs where tenant_id=$1 and target_id=$2 order by created_at", [s.t, rev.id])).rows.map(r => r.action);
    expect(actions).toEqual(expect.arrayContaining(["gbp.reply.edit", "gbp.reply.approve", "gbp.reply.publish"]));
    expect((await pool.query("select count(*)::int n from webhook_deliveries where tenant_id=$1 and event='conversation.completed'", [s.t])).rows[0].n).toBeGreaterThanOrEqual(2);
  });

  it("auto-publishes only 4-5 star reviews on opted-in listings", async () => {
    const s = await tenant({ bundled: 100 });
    await connectMock(pool, s.ctx, ENV); await refreshLocations(pool, s.ctx, deps());
    const [loc] = (await pool.query("select id from gbp_locations where tenant_id=$1 and location_name='locations/mock-main'", [s.t])).rows;
    await updateLocation(pool, s.ctx, loc.id, { branchId: s.branch, agentId: s.agent, enabled: true, autoPublishPositive: true });
    const r = await gbpTick(pool, { now: NOW, deps: deps() });
    const pub = (await pool.query("select rating from gbp_reviews where tenant_id=$1 and status='published' and auto_published order by rating", [s.t])).rows.map(x => x.rating);
    expect(pub.length).toBe(r.gbpAutoPublished); expect(pub.every(x => x >= 4)).toBe(true);
    expect((await pool.query("select count(*)::int n from gbp_reviews where tenant_id=$1 and rating<=3 and status='draft'", [s.t])).rows[0].n).toBe(3);
    expect(Number((await pool.query("select bundled_remaining from entitlements where tenant_id=$1 and product_id=$2", [s.t, s.gbp])).rows[0].bundled_remaining)).toBe(100 - pub.length);
  });

  it("posts: draft from a brief, scheduled approval, published by the tick, metered once", async () => {
    const s = await tenant();
    await connectMock(pool, s.ctx, ENV); await refreshLocations(pool, s.ctx, deps());
    const [loc] = (await pool.query("select id from gbp_locations where tenant_id=$1 and location_name='locations/mock-main'", [s.t])).rows;
    await updateLocation(pool, s.ctx, loc.id, { branchId: s.branch, agentId: s.agent, enabled: false, autoPublishPositive: false });
    const id = await createPost(pool, s.ctx, { locationId: loc.id, topicType: "STANDARD", brief: "Admissions open for 2027" }, deps());
    await expect(approvePost(pool, s.viewer, id, null, deps())).rejects.toThrow(/read-only/);
    expect(await approvePost(pool, s.ctx, id, new Date(NOW.getTime() + 3600_000), deps())).toBe("scheduled");
    expect((await gbpTick(pool, { now: NOW, deps: deps() })).gbpPostsPublished).toBe(0);
    const later = new Date(NOW.getTime() + 2 * 3600_000);
    expect((await gbpTick(pool, { now: later, deps: deps({ now: () => later }) })).gbpPostsPublished).toBe(1);
    expect((await pool.query("select status, usage_record_id is not null billed from gbp_posts where id=$1", [id])).rows[0]).toEqual({ status: "published", billed: true });
    expect((await gbpTick(pool, { now: later, deps: deps({ now: () => later }) })).gbpPostsPublished).toBe(0);
    expect((await pool.query("select count(*)::int n from usage_records where tenant_id=$1 and unit='message'", [s.t])).rows[0].n).toBe(1);
    expect((await pool.query("select count(*)::int n from webhook_deliveries where tenant_id=$1 and event='gbp.post.published'", [s.t])).rows[0].n).toBe(1);
  });

  it("is off unless launched or GBP_ENABLED=on", async () => {
    const r = await gbpTick(pool, { now: NOW, deps: { env: {}, now: () => NOW } });
    expect(r).toEqual({ gbpReviewsCreated: 0, gbpAutoPublished: 0, gbpPostsPublished: 0, gbpErrors: 0 });
  });
});

describe("GBP RLS", () => {
  it("tenants only see their own GBP rows; viewers cannot write; connections are admin-read only", async () => {
    const a = await tenant(), b = await tenant();
    const m = (t: string, u: string, r: string) => pool.query("insert into memberships(tenant_id,user_id,role) values ($1,$2,$3)", [t, u, r]);
    await m(a.t, a.ctx.userId, "tenant_admin"); await m(a.t, a.viewer.userId, "viewer"); await m(b.t, b.ctx.userId, "tenant_admin");
    await connectMock(pool, a.ctx, ENV); await refreshLocations(pool, a.ctx, deps());
    await pool.query("grant usage on schema public, auth to authenticated; grant all on all tables in schema public to authenticated; grant execute on all functions in schema public to authenticated");
    const as = async <T>(user: string, fn: (c: pg.PoolClient) => Promise<T>) => {
      const c = await pool.connect();
      try { await c.query("begin"); await c.query("set local role authenticated"); await c.query("select set_config('request.jwt.claim.sub', $1, true)", [user]); const r = await fn(c); await c.query("rollback"); return r; }
      finally { c.release(); }
    };
    expect((await as(a.ctx.userId, c => c.query("select id from gbp_locations"))).rowCount).toBe(2);
    expect((await as(b.ctx.userId, c => c.query("select id from gbp_locations"))).rowCount).toBe(0);
    expect((await as(a.viewer.userId, c => c.query("select id from gbp_connections"))).rowCount).toBe(0);
    expect((await as(a.ctx.userId, c => c.query("select id from gbp_connections"))).rowCount).toBe(1);
    await expect(as(a.viewer.userId, c => c.query("update gbp_locations set enabled=true where tenant_id=$1 returning id", [a.t]).then(r => { if (!r.rowCount) throw new Error("row-level security"); }))).rejects.toThrow(/row-level security/);
    await expect(as(a.ctx.userId, c => c.query("update gbp_connections set status='active' where tenant_id=$1 returning id", [a.t]).then(r => { if (!r.rowCount) throw new Error("row-level security"); }))).rejects.toThrow(/row-level security/);
  });
});
