import { describe, it, expect, beforeAll, afterAll } from "vitest";
import pg from "pg";
import { execSync } from "node:child_process";
import { randomUUID as uuid } from "node:crypto";
import {
  startTopup, startPackPurchase, settlePayment, handleRazorpayWebhook, issueInvoice, withTx, loadSettings, sellerParty, gstFor, expireSubscriptions, tenantAccess,
  selectRenewalReminders, markReminderSent, selectLowBalanceAlerts, markLowBalanceAlerted, getTenantBillingOverview, getTenantInvoice, renderInvoicePdf,
  financeRows, groupFinance, totalsOf, outstandingDues, upcomingRenewals, loadProviderCosts, providerCostPaise, financialYearIst, syncEntitlement,
  type BillingDeps, type StartResult, type StartedOrder, type InvoiceRow,
} from "../src";
import { FakeRazorpay, checkoutSig, webhookBody } from "./fake-razorpay";

const DB = "botbricks_billing_test"; // MUST be exactly this name
const base = { host: "localhost", user: "postgres", password: process.env.PGPASSWORD ?? "postgres" };
let pool: pg.Pool; let admin: pg.Client;
let calling: string; const pk: Record<string, string> = {};
const DAY = 86_400_000;
const T0 = new Date("2026-12-04T05:00:00Z");

const fake = new FakeRazorpay();
const deps = (now: Date = T0): BillingDeps => ({ db: pool as any, provider: fake.provider(), clock: () => now });
const started = (r: StartResult): StartedOrder => { if (!("orderId" in r)) throw new Error(JSON.stringify(r)); return r; };
async function tenant(state: string | null = "36", name = "Tenant"): Promise<string> {
  const id = uuid();
  await pool.query("insert into tenants(id,name,gstin,state_code,address,billing_email) values ($1,$2,$3,$4,'1 Main Rd, Hyderabad','bill@example.com')", [id, `${name}-${id.slice(0, 6)}`, state ? `${state}ABCDE1234F1Z5` : null, state]);
  return id;
}
/** Create an order for `tenantId`, customer pays it, returns ids. */
async function payTopup(tenantId: string, creditPaise: number, now = T0, status: "captured" | "authorized" = "captured") {
  const o = started(await startTopup(deps(now), { tenantId, creditPaise }));
  const p = fake.pay(o.orderId, status);
  return { o, p };
}
const wallet = async (t: string) => Number((await pool.query("select balance_paise from wallets where tenant_id=$1", [t])).rows[0]?.balance_paise ?? 0);
const count = async (sql: string, params: unknown[] = []) => Number((await pool.query(sql, params)).rows[0].n);

beforeAll(async () => {
  execSync(`bash scripts/db-reset.sh ${DB}`, { cwd: "../..", env: { ...process.env, PGPASSWORD: base.password }, stdio: "pipe" });
  pool = new pg.Pool({ ...base, database: DB, max: 20 });
  admin = new pg.Client({ ...base, database: DB }); await admin.connect();
  await admin.query("grant usage on schema public, auth to authenticated; grant all on all tables in schema public to authenticated; grant execute on all functions in schema public to authenticated");
  calling = (await pool.query("select id from products where slug='calling'")).rows[0].id;
  for (const r of (await pool.query("select id, slug from packs where product_id=$1", [calling])).rows) pk[r.slug] = r.id;
  await pool.query("update packs set bundled_units=100 where slug='team'");
  await pool.query("update platform_settings set value = value || '{\"address\":\"Hyderabad, Telangana\",\"gstin\":\"36AAAAA0000A1Z5\"}'::jsonb where key='billing'");
});
afterAll(async () => { await admin.end(); await pool.end(); });

describe("wallet top-up: signed, idempotent, invoiced", () => {
  it("credits the wallet once on captured payment and issues a CGST+SGST invoice (intra-state)", async () => {
    const t = await tenant("36");
    const { o, p } = await payTopup(t, 100_000);
    expect(o.amountPaise).toBe(118_000); expect(o.basePaise).toBe(100_000); expect(o.gstPaise).toBe(18_000);
    expect(fake.orders.get(o.orderId)!.amount).toBe(118_000);
    const { raw, sig } = webhookBody("payment.captured", p);
    expect((await handleRazorpayWebhook(deps(), raw, sig)).status).toBe(200);
    expect(await wallet(t)).toBe(100_000);
    const inv = (await pool.query("select * from invoices where tenant_id=$1", [t])).rows;
    expect(inv).toHaveLength(1);
    expect(inv[0]).toMatchObject({ kind: "topup", fy: "2026-27", hsn_sac: "998314" });
    expect([Number(inv[0].taxable_paise), Number(inv[0].cgst_paise), Number(inv[0].sgst_paise), Number(inv[0].igst_paise), Number(inv[0].total_paise)]).toEqual([100_000, 9_000, 9_000, 0, 118_000]);
    expect(inv[0].number).toMatch(/^BB\/2026-27\/\d{5}$/);
  });

  it("inter-state tenant gets IGST", async () => {
    const t = await tenant("29");
    const { o, p } = await payTopup(t, 50_000);
    expect(o.amountPaise).toBe(59_000);
    await settlePayment(deps(), o.orderId, p.id);
    const inv = (await pool.query("select * from invoices where tenant_id=$1", [t])).rows[0];
    expect([Number(inv.cgst_paise), Number(inv.sgst_paise), Number(inv.igst_paise)]).toEqual([0, 0, 9_000]);
  });

  it("webhook replay credits exactly once (and so does the browser confirm)", async () => {
    const t = await tenant();
    const { o, p } = await payTopup(t, 250_000);
    const { raw, sig } = webhookBody("payment.captured", p);
    for (let i = 0; i < 4; i++) expect((await handleRazorpayWebhook(deps(), raw, sig)).status).toBe(200);
    const again = webhookBody("order.paid", p);
    expect((await handleRazorpayWebhook(deps(), again.raw, again.sig)).status).toBe(200);
    expect(await settlePayment(deps(), o.orderId, p.id)).toMatchObject({ ok: true, alreadySettled: true });
    expect(await wallet(t)).toBe(250_000);
    expect(await count("select count(*) n from wallet_transactions where tenant_id=$1 and kind='topup'", [t])).toBe(1);
    expect(await count("select count(*) n from invoices where tenant_id=$1", [t])).toBe(1);
  });

  it("concurrent browser + webhook + retries still credit once", async () => {
    const t = await tenant();
    const { o, p } = await payTopup(t, 100_000);
    const { raw, sig } = webhookBody("payment.captured", p);
    await Promise.all([
      ...Array.from({ length: 6 }, () => settlePayment(deps(), o.orderId, p.id)),
      ...Array.from({ length: 6 }, () => handleRazorpayWebhook(deps(), raw, sig)),
    ]);
    expect(await wallet(t)).toBe(100_000);
    expect(await count("select count(*) n from wallet_transactions where tenant_id=$1", [t])).toBe(1);
    expect(await count("select count(*) n from invoices where tenant_id=$1", [t])).toBe(1);
  });

  it("db-level backstop: a duplicate topup wallet_transaction for the same order cannot be inserted", async () => {
    const t = await tenant();
    const { o, p } = await payTopup(t, 100_000);
    await settlePayment(deps(), o.orderId, p.id);
    await expect(pool.query("insert into wallet_transactions(tenant_id,amount_paise,kind,ref_type,ref_id) values ($1,100000,'topup','payment',$2)", [t, o.orderId])).rejects.toThrow(/unique|duplicate/);
  });

  it("a second payment on a settled order is recorded for refund, never credited", async () => {
    const t = await tenant();
    const { o, p } = await payTopup(t, 100_000);
    await settlePayment(deps(), o.orderId, p.id);
    const p2 = fake.pay(o.orderId);
    expect(await settlePayment(deps(), o.orderId, p2.id)).toMatchObject({ ok: true });
    expect(await wallet(t)).toBe(100_000);
    expect((await pool.query("select extra_payment_ids from payments where provider_order_id=$1", [o.orderId])).rows[0].extra_payment_ids).toEqual([p2.id]);
  });

  it("authorized payments are captured first; unpaid/mismatched payments credit nothing", async () => {
    const t = await tenant();
    const a = await payTopup(t, 100_000, T0, "authorized");
    expect(await settlePayment(deps(), a.o.orderId, a.p.id)).toMatchObject({ ok: true });
    expect(await wallet(t)).toBe(100_000);

    const u = started(await startTopup(deps(), { tenantId: t, creditPaise: 100_000 }));
    const created = fake.pay(u.orderId, "created");
    expect(await settlePayment(deps(), u.orderId, created.id)).toMatchObject({ ok: false, pending: true });
    const hook = webhookBody("payment.captured", created);
    expect((await handleRazorpayWebhook(deps(), hook.raw, hook.sig)).status).toBe(503); // Razorpay retries

    const m = started(await startTopup(deps(), { tenantId: t, creditPaise: 100_000 }));
    const wrongAmt = fake.pay(m.orderId, "captured", 100);
    expect(await settlePayment(deps(), m.orderId, wrongAmt.id)).toMatchObject({ ok: false });
    const otherOrder = started(await startTopup(deps(), { tenantId: t, creditPaise: 100_000 }));
    const wrongOrder = fake.pay(otherOrder.orderId);
    expect(await settlePayment(deps(), m.orderId, wrongOrder.id)).toMatchObject({ ok: false });
    expect(await wallet(t)).toBe(100_000);
  });

  it("webhook: bad signature is rejected, unknown orders and other events are acknowledged", async () => {
    const t = await tenant();
    const { o, p } = await payTopup(t, 100_000);
    const { raw } = webhookBody("payment.captured", p);
    expect((await handleRazorpayWebhook(deps(), raw, "deadbeef")).status).toBe(401);
    expect((await handleRazorpayWebhook(deps(), raw, null)).status).toBe(401);
    expect((await handleRazorpayWebhook(deps(), raw + " ", webhookBody("payment.captured", p).sig)).status).toBe(401);
    expect(await wallet(t)).toBe(0);
    const foreign = webhookBody("payment.captured", { id: "pay_x", order_id: "order_someone_else", amount: 100, currency: "INR", status: "captured" });
    expect((await handleRazorpayWebhook(deps(), foreign.raw, foreign.sig)).status).toBe(200);
    const failed = webhookBody("payment.failed", p);
    expect((await handleRazorpayWebhook(deps(), failed.raw, failed.sig)).status).toBe(200);
    expect(await wallet(t)).toBe(0);
    expect(o.orderId).toBeTruthy();
  });

  it("rejects out-of-range top-ups", async () => {
    const t = await tenant();
    for (const bad of [0, 99, 10_000_001, 1.5, "abc", -5]) expect(await startTopup(deps(), { tenantId: t, creditPaise: bad })).toMatchObject({ ok: false });
  });
});

describe("invoice numbering", () => {
  const issue = (c: pg.PoolClient, t: string, now: Date) => issueInvoice(c, {
    tenantId: t, kind: "other", gst: gstFor(10_000, "36", "36"), gstRatePct: 18, lines: [{ description: "x", sac: "998314", taxablePaise: 10_000 }], description: "x",
    buyer: { name: "B" }, seller: { name: "S" }, sac: "998314", now });
  it("50 concurrent issuers get 1..50 with no gaps or duplicates", async () => {
    const t = await tenant(); const now = new Date("2027-05-10T05:00:00Z"); // FY 2027-28, fresh counter
    const rows = await Promise.all(Array.from({ length: 50 }, () => withTx(pool as any, c => issue(c, t, now))));
    const seqs = rows.map(r => r.seq).sort((a, b) => a - b);
    expect(seqs).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
    expect(new Set(rows.map(r => r.number)).size).toBe(50);
    expect(rows.find(r => r.seq === 1)!.number).toBe("BB/2027-28/00001");
  });
  it("a rolled-back invoice leaves no gap", async () => {
    const t = await tenant(); const now = new Date("2028-05-10T05:00:00Z");
    const a = await withTx(pool as any, c => issue(c, t, now));
    await expect(withTx(pool as any, async c => { await issue(c, t, now); throw new Error("boom"); })).rejects.toThrow("boom");
    const b = await withTx(pool as any, c => issue(c, t, now));
    expect([a.seq, b.seq]).toEqual([1, 2]);
  });
  it("each financial year restarts at 1; April 1 IST is the new FY", async () => {
    const t = await tenant();
    const a = await withTx(pool as any, c => issue(c, t, new Date("2030-03-31T17:00:00Z"))); // 22:30 IST 31 Mar
    const b = await withTx(pool as any, c => issue(c, t, new Date("2030-03-31T19:00:00Z"))); // 00:30 IST 1 Apr
    expect([a.number, b.number]).toEqual(["BB/2029-30/00001", "BB/2030-31/00001"]);
  });
  it("invoice numbers are unique at the database level", async () => {
    await expect(pool.query("insert into invoices(tenant_id,fy,seq,number,taxable_paise,total_paise) select tenant_id,fy,seq+1000,number,taxable_paise,total_paise from invoices limit 1")).rejects.toThrow(/unique|duplicate/);
  });
});

describe("pack purchase, upgrade, downgrade, renewal, expiry", () => {
  async function buy(t: string, slug: string, extra: number, now: Date) {
    const o = started(await startPackPurchase(deps(now), { tenantId: t, packId: pk[slug]!, extraAgents: extra }));
    const p = fake.pay(o.orderId);
    const s = await settlePayment(deps(now), o.orderId, p.id);
    expect(s.ok).toBe(true);
    return { o, s };
  }
  const ent = async (t: string) => (await pool.query("select * from entitlements where tenant_id=$1 and product_id=$2", [t, calling])).rows[0];
  const sub = async (t: string) => (await pool.query("select * from tenant_subscriptions where tenant_id=$1 order by starts_at, ends_at", [t])).rows;

  it("yearly pack sets subscription + entitlements and issues a GST invoice", async () => {
    const t = await tenant("36"); await pool.query("update tenants set status='expired' where id=$1", [t]);
    const { o } = await buy(t, "single", 0, T0);
    expect(o.amountPaise).toBe(3_540_000); expect(o.purpose).toBe("pack");
    const [s] = await sub(t);
    expect(new Date(s.starts_at).toISOString()).toBe(T0.toISOString()); expect(new Date(s.ends_at).toISOString()).toBe("2027-12-04T05:00:00.000Z");
    expect(await ent(t)).toMatchObject({ max_active_agents: 1, max_users: 3, max_concurrent: 3 });
    expect(Number((await ent(t)).bundled_remaining)).toBe(0);
    const inv = (await pool.query("select * from invoices where tenant_id=$1", [t])).rows[0];
    expect(inv).toMatchObject({ kind: "pack", product_id: calling }); expect(Number(inv.taxable_paise)).toBe(3_000_000); expect(Number(inv.cgst_paise)).toBe(270_000);
    expect((await pool.query("select status from tenants where id=$1", [t])).rows[0].status).toBe("active");
  });

  it("phone numbers: one landline included, extras bought with the pack, a mobile added mid-year pro-rated, removal at renewal", async () => {
    const t = await tenant("36");
    expect((await buy(t, "single", 0, T0)).o.amountPaise).toBe(3_540_000);
    expect(await ent(t)).toMatchObject({ max_landlines: 1, max_mobiles: 0 });

    const t2 = await tenant("36");
    const o = started(await startPackPurchase(deps(T0), { tenantId: t2, packId: pk.single!, extraLandlines: 1, mobileNumbers: 1 }));
    expect(o.basePaise).toBe(3_000_000 + 900_000 + 1_800_000 - 900_000);     // pack + extra landline + mobile replacing the included landline
    expect(o.description).toContain("1 extra landline(s) + 1 mobile number(s)");
    await settlePayment(deps(T0), o.orderId, fake.pay(o.orderId).id);
    expect(await ent(t2)).toMatchObject({ max_landlines: 1, max_mobiles: 1 });
    expect((await sub(t2))[0]).toMatchObject({ extra_landlines: 1, mobile_numbers: 1 });

    const mid = new Date(T0.getTime() + 182 * DAY);
    const up = started(await startPackPurchase(deps(mid), { tenantId: t2, packId: pk.single!, extraLandlines: 1, mobileNumbers: 2 }));
    expect(up.purpose).toBe("upgrade");
    expect(up.basePaise).toBeGreaterThan(800_000); expect(up.basePaise).toBeLessThan(1_000_000);   // about half a year of Rs 18,000
    await settlePayment(deps(mid), up.orderId, fake.pay(up.orderId).id);
    expect(await ent(t2)).toMatchObject({ max_landlines: 1, max_mobiles: 2 });

    const down = await startPackPurchase(deps(mid), { tenantId: t2, packId: pk.single!, extraLandlines: 0, mobileNumbers: 0 });
    expect(down).toMatchObject({ ok: true, scheduled: true });
    expect((await sub(t2))[0]).toMatchObject({ pending_extra_landlines: 0, pending_mobile_numbers: 0, mobile_numbers: 2 });
    expect(await ent(t2)).toMatchObject({ max_mobiles: 2 });
    expect(await startPackPurchase(deps(mid), { tenantId: t2, packId: pk.single!, mobileNumbers: 99 })).toMatchObject({ ok: false });
  });

  it("extra agents add-on increases the agent cap and price", async () => {
    const t = await tenant();
    const { o } = await buy(t, "single", 2, T0);
    expect(o.basePaise).toBe(3_000_000 + 2 * 1_000_000);
    expect((await ent(t)).max_active_agents).toBe(3);
  });

  it("enterprise (custom) cannot be bought online; too-early renewal is refused", async () => {
    const t = await tenant();
    expect(await startPackPurchase(deps(), { tenantId: t, packId: pk.enterprise! })).toMatchObject({ ok: false });
    await buy(t, "single", 0, T0);
    expect(await startPackPurchase(deps(new Date(T0.getTime() + 10 * DAY)), { tenantId: t, packId: pk.single! })).toMatchObject({ ok: false });
  });

  it("mid-year upgrade is pro-rated, takes effect at once, adds bundled minutes", async () => {
    const t = await tenant("29"); // inter-state
    await buy(t, "single", 0, T0);
    const half = new Date(T0.getTime() + 182.5 * DAY);
    const { o } = await buy(t, "team", 0, half);
    const s = (await sub(t))[0];
    const total = new Date(s.ends_at).getTime() - new Date(s.starts_at).getTime();
    const expected = Math.round((2_500_000 * (new Date(s.ends_at).getTime() - half.getTime())) / total);
    expect(o.purpose).toBe("upgrade"); expect(o.basePaise).toBe(expected);
    expect(o.amountPaise).toBe(Math.round(expected * 1.18));
    expect(await sub(t)).toHaveLength(1); expect(s.pack_id).toBe(pk.team);
    expect(await ent(t)).toMatchObject({ max_active_agents: 3, max_users: 10, max_concurrent: 5 });
    expect(Number((await ent(t)).bundled_remaining)).toBe(100);
    expect(new Date(s.ends_at).toISOString()).toBe("2027-12-04T05:00:00.000Z"); // term unchanged
    const inv = (await pool.query("select * from invoices where tenant_id=$1 and kind='upgrade'", [t])).rows[0];
    expect(Number(inv.igst_paise)).toBeGreaterThan(0);
  });

  it("downgrade is scheduled for renewal; renewing applies it, resets bundled minutes, and chains the term", async () => {
    const t = await tenant();
    await buy(t, "team", 0, T0);
    await pool.query("update entitlements set bundled_remaining=40 where tenant_id=$1", [t]); // used 60
    const r = await startPackPurchase(deps(new Date(T0.getTime() + 60 * DAY)), { tenantId: t, packId: pk.single! });
    expect(r).toMatchObject({ ok: true, scheduled: true });
    expect((await sub(t))[0].pending_pack_id).toBe(pk.single);
    expect(await ent(t)).toMatchObject({ max_active_agents: 3 }); // unchanged until renewal

    const inWindow = new Date("2027-12-04T05:00:00Z").getTime() - 20 * DAY;
    const { o } = await buy(t, "single", 0, new Date(inWindow));
    expect(o.purpose).toBe("renewal"); expect(o.basePaise).toBe(3_000_000);
    const subs = await sub(t);
    expect(subs).toHaveLength(2);
    expect(new Date(subs[1].starts_at).toISOString()).toBe(new Date(subs[0].ends_at).toISOString());
    expect(subs[0].pending_pack_id).toBeNull();
    expect(Number((await ent(t)).bundled_remaining)).toBe(40); // old term still running
    // Daily job at the boundary: new term takes over.
    await expireSubscriptions(pool as any, new Date(new Date(subs[0].ends_at).getTime() + 1000));
    expect(await ent(t)).toMatchObject({ max_active_agents: 1, max_users: 3 });
    expect(Number((await ent(t)).bundled_remaining)).toBe(0);
    expect(new Date((await ent(t)).expires_at).toISOString()).toBe(new Date(subs[1].ends_at).toISOString());
    expect((await pool.query("select status from tenants where id=$1", [t])).rows[0].status).toBe("active");
  });

  it("expiry pauses agents, marks tenant expired; read-only grace then locked; renewal after expiry restores", async () => {
    const t = await tenant();
    await buy(t, "single", 0, T0);
    const a = uuid(); await pool.query("insert into agents(id,tenant_id,product_id,name,status) values ($1,$2,$3,'Bot','active')", [a, t, calling]);
    const ends = new Date("2027-12-04T05:00:00Z");
    expect(await tenantAccess(pool as any, t, new Date(ends.getTime() - 1))).toBe("active");
    const res = await expireSubscriptions(pool as any, new Date(ends.getTime() + 1000));
    expect(res.filter(r => r.tenantId === t)).toEqual([expect.objectContaining({ agentsPaused: 1 })]);
    expect((await pool.query("select status from agents where id=$1", [a])).rows[0].status).toBe("paused");
    expect((await pool.query("select status from tenants where id=$1", [t])).rows[0].status).toBe("expired");
    expect(new Date((await ent(t)).expires_at).getTime()).toBeLessThanOrEqual(ends.getTime());
    expect(await tenantAccess(pool as any, t, new Date(ends.getTime() + 5 * DAY))).toBe("grace");
    expect(await tenantAccess(pool as any, t, new Date(ends.getTime() + 20 * DAY))).toBe("locked");
    expect(await tenantAccess(pool as any, await tenant(), T0)).toBe("none");
    // read-only: data (e.g. wallet/invoices) remains readable via overview
    const ov = await getTenantBillingOverview(pool as any, t, new Date(ends.getTime() + 5 * DAY));
    expect(ov.subscriptions[0]).toMatchObject({ access: "grace" });
    // Renewing after expiry starts a fresh term from now.
    const later = new Date(ends.getTime() + 5 * DAY);
    const { o } = await buy(t, "single", 0, later);
    expect(o.purpose).toBe("pack");
    expect((await pool.query("select status from tenants where id=$1", [t])).rows[0].status).toBe("active");
    expect((await ent(t)).max_active_agents).toBe(1);
  });

  it("syncEntitlement is idempotent", async () => {
    const t = await tenant(); await buy(t, "team", 0, T0);
    await pool.query("update entitlements set bundled_remaining=7 where tenant_id=$1", [t]);
    await syncEntitlement(pool as any, t, calling, T0); await syncEntitlement(pool as any, t, calling, T0);
    expect(Number((await ent(t)).bundled_remaining)).toBe(7);
  });
});

describe("renewal reminders and low-balance alerts (job queries)", () => {
  it("30/15/7 fire once each; renewed terms are not reminded", async () => {
    const t = await tenant();
    const o = started(await startPackPurchase(deps(T0), { tenantId: t, packId: pk.single! })); await settlePayment(deps(T0), o.orderId, fake.pay(o.orderId).id);
    const ends = new Date("2027-12-04T05:00:00Z");
    const mine = async (now: Date) => (await selectRenewalReminders(pool as any, now)).filter(c => c.tenantId === t);
    expect(await mine(new Date(ends.getTime() - 31 * DAY))).toHaveLength(0);
    const c30 = await mine(new Date(ends.getTime() - 30 * DAY)); expect(c30).toHaveLength(1); expect(c30[0]).toMatchObject({ daysBefore: 30 });
    await markReminderSent(pool as any, c30[0]!, T0); await markReminderSent(pool as any, c30[0]!, T0);
    expect(await mine(new Date(ends.getTime() - 29 * DAY))).toHaveLength(0);
    const c15 = await mine(new Date(ends.getTime() - 14.5 * DAY)); expect(c15[0]).toMatchObject({ daysBefore: 15 }); await markReminderSent(pool as any, c15[0]!, T0);
    const c7 = await mine(new Date(ends.getTime() - 6 * DAY)); expect(c7[0]).toMatchObject({ daysBefore: 7 }); await markReminderSent(pool as any, c7[0]!, T0);
    expect(await mine(new Date(ends.getTime() - 1 * DAY))).toHaveLength(0);
    expect(await mine(new Date(ends.getTime() + DAY))).toHaveLength(0); // expired: no reminder
    // renewal chained => no more reminders for the old term
    const t2 = await tenant();
    const o2 = started(await startPackPurchase(deps(T0), { tenantId: t2, packId: pk.single! })); await settlePayment(deps(T0), o2.orderId, fake.pay(o2.orderId).id);
    const rn = started(await startPackPurchase(deps(new Date(ends.getTime() - 20 * DAY)), { tenantId: t2, packId: pk.single! }));
    await settlePayment(deps(new Date(ends.getTime() - 20 * DAY)), rn.orderId, fake.pay(rn.orderId).id);
    expect((await selectRenewalReminders(pool as any, new Date(ends.getTime() - 10 * DAY))).filter(c => c.tenantId === t2)).toHaveLength(0);
  });

  it("low balance alert once per top-up cycle", async () => {
    const t = await tenant();
    await pool.query("insert into wallets(tenant_id,balance_paise,low_threshold_paise) values ($1,40000,50000)", [t]);
    const mine = async () => (await selectLowBalanceAlerts(pool as any)).filter(c => c.tenantId === t);
    const [c] = await mine(); expect(c).toMatchObject({ balancePaise: 40000, cycleRef: "initial" });
    await markLowBalanceAlerted(pool as any, c!, T0);
    expect(await mine()).toHaveLength(0);
    const { o, p } = await payTopup(t, 10_000); await settlePayment(deps(), o.orderId, p.id); // 50000: still <= threshold; new cycle
    const again = await mine(); expect(again).toHaveLength(1); expect(again[0]!.cycleRef).not.toBe("initial");
    await pool.query("update wallets set balance_paise=900000 where tenant_id=$1", [t]);
    expect(await mine()).toHaveLength(0);
  });
});

describe("super-admin finance", () => {
  it("per tenant / product / month: revenue, provider cost, gross margin, minutes, dues, renewals", async () => {
    const A = await tenant("36", "FinA"), B = await tenant("29", "FinB");
    const now = new Date("2031-06-15T05:00:00Z"); // isolated month
    for (const [t, slug] of [[A, "single"], [B, "team"]] as const) {
      const o = started(await startPackPurchase(deps(now), { tenantId: t, packId: pk[slug]! })); await settlePayment(deps(now), o.orderId, fake.pay(o.orderId).id);
    }
    // top-ups are not revenue
    const tp = await payTopup(A, 500_000, now); await settlePayment(deps(now), tp.o.orderId, tp.p.id);
    const ins = (t: string, secs: number, mins: number, amt: number, cost: number) => pool.query(
      "insert into usage_records(tenant_id,product_id,conversation_id,unit,raw_seconds,billed_units,amount_paise,provider_cost_paise,provider,created_at) values ($1,$2,$3,'minute',$4,$5,$6,$7,'sarvam',$8)", [t, calling, uuid(), secs, mins, amt, cost, now]);
    await ins(A, 100, 2, 1400, 710); await ins(A, 60, 1, 700, 355); await ins(B, 300, 5, 3500, 1775);
    const range = { from: new Date("2031-06-01T00:00:00+05:30"), to: new Date("2031-07-01T00:00:00+05:30") };
    const rows = await financeRows(pool as any, range);
    const tot = totalsOf(rows);
    expect(tot).toMatchObject({ packRevenuePaise: 3_000_000 + 5_500_000, usageRevenuePaise: 5600, providerCostPaise: 2840, minutes: 8 });
    expect(tot.grossMarginPaise).toBe(8_500_000 + 5600 - 2840);
    const byTenant = groupFinance(rows, "tenant");
    const a = byTenant.find(r => r.tenantId === A)!;
    expect(a).toMatchObject({ packRevenuePaise: 3_000_000, usageRevenuePaise: 2100, providerCostPaise: 1065, minutes: 3 });
    expect(a.usageMarginPct).toBe(49.29);
    expect(groupFinance(rows, "product")).toHaveLength(1);
    expect(groupFinance(rows, "month").map(m => m.key)).toEqual(["2031-06"]);
    const only = await financeRows(pool as any, { ...range, tenantId: B });
    expect(totalsOf(only).packRevenuePaise).toBe(5_500_000);
    // date range excludes
    expect(await financeRows(pool as any, { from: new Date("2031-07-01T00:00:00+05:30"), to: new Date("2031-08-01T00:00:00+05:30") })).toHaveLength(0);

    await pool.query("insert into wallets(tenant_id,balance_paise) values ($1,-2500) on conflict (tenant_id) do update set balance_paise=-2500", [B]);
    expect((await outstandingDues(pool as any)).find(d => d.tenantId === B)).toMatchObject({ duesPaise: 2500 });
    const ren = await upcomingRenewals(pool as any, new Date("2032-05-20T05:00:00Z"), 60);
    expect(ren.map(r => r.tenantId)).toEqual(expect.arrayContaining([A, B]));
  });

  it("provider cost reference is configurable data", async () => {
    const costs = await loadProviderCosts(pool as any);
    const sarvam = costs.find(c => c.provider === "sarvam")!;
    expect(sarvam.costPerUnitPaise).toBe(355);
    expect(providerCostPaise(10, sarvam.costPerUnitPaise)).toBe(3550);
    await pool.query("update provider_configs set cost_per_unit_paise=400 where provider='sarvam'");
    expect((await loadProviderCosts(pool as any)).find(c => c.provider === "sarvam")!.costPerUnitPaise).toBe(400);
    await pool.query("update provider_configs set cost_per_unit_paise=355 where provider='sarvam'");
  });
});

describe("tenant isolation of billing reads", () => {
  it("overview, transactions and invoices only ever contain the caller's tenant", async () => {
    const A = await tenant(), B = await tenant();
    const a = await payTopup(A, 100_000); await settlePayment(deps(), a.o.orderId, a.p.id);
    const b = await payTopup(B, 200_000); await settlePayment(deps(), b.o.orderId, b.p.id);
    const ovA = await getTenantBillingOverview(pool as any, A, T0), ovB = await getTenantBillingOverview(pool as any, B, T0);
    expect(ovA.wallet.balancePaise).toBe(100_000); expect(ovB.wallet.balancePaise).toBe(200_000);
    expect(ovA.invoices).toHaveLength(1); expect(ovA.transactions).toHaveLength(1);
    const invB = (await pool.query("select id from invoices where tenant_id=$1", [B])).rows[0].id;
    expect(ovA.invoices.map(i => i.id)).not.toContain(invB);
    expect(await getTenantInvoice(pool as any, A, invB)).toBeNull();
    expect(await getTenantInvoice(pool as any, B, invB)).not.toBeNull();
  });

  it("RLS: members read only their payments/invoices; nobody can write money tables as a tenant", async () => {
    const A = await tenant(), B = await tenant(); const ua = uuid();
    await pool.query("insert into memberships(tenant_id,user_id,role) values ($1,$2,'tenant_admin')", [A, ua]);
    const pa = await payTopup(A, 100_000); await settlePayment(deps(), pa.o.orderId, pa.p.id);
    const pb = await payTopup(B, 100_000); await settlePayment(deps(), pb.o.orderId, pb.p.id);
    const as = async <T,>(fn: (c: pg.Client) => Promise<T>) => {
      const c = new pg.Client({ ...base, database: DB }); await c.connect();
      try { await c.query("begin"); await c.query("set local role authenticated"); await c.query("select set_config('request.jwt.claim.sub',$1,true)", [ua]); const r = await fn(c); await c.query("rollback"); return r; } finally { await c.end(); }
    };
    expect(await as(async c => (await c.query("select distinct tenant_id from payments")).rows.map(r => r.tenant_id))).toEqual([A]);
    expect(await as(async c => (await c.query("select distinct tenant_id from invoices")).rows.map(r => r.tenant_id))).toEqual([A]);
    const denied = async (f: (c: pg.Client) => Promise<unknown>) => expect(as(f)).rejects.toThrow(/row-level security|permission denied/);
    await denied(c => c.query("insert into payments(tenant_id,provider_order_id,purpose,base_paise,total_paise) values ($1,'o_x','topup',1,1)", [A]));
    expect(await as(async c => (await c.query("update payments set status='paid' where tenant_id=$1", [A])).rowCount)).toBe(0); // RLS hides rows from UPDATE
    await denied(c => c.query("select next_invoice_seq('2099-00')"));
    expect(await as(async c => (await c.query("select * from platform_settings")).rows)).toEqual([]);
    expect(await as(async c => (await c.query("update wallets set balance_paise=999999999 where tenant_id=$1", [A])).rowCount)).toBe(0);
  });
});

describe("GST invoice PDF", () => {
  it("renders deterministic PDFs for intra-state and inter-state invoices from stored data", async () => {
    const s = await loadSettings(pool as any);
    expect(s.sacCode).toBe("998314"); expect(sellerParty(s).stateCode).toBe("36");
    for (const state of ["36", "29"]) {
      const t = await tenant(state);
      const { o, p } = await payTopup(t, 100_000); const r = await settlePayment(deps(), o.orderId, p.id);
      if (!r.ok || !r.invoice) throw new Error("no invoice");
      const row = (await getTenantInvoice(pool as any, t, r.invoice.id))!;
      const a = await renderInvoicePdf(row.invoice as InvoiceRow, { paymentRef: row.paymentRef }); const b = await renderInvoicePdf(row.invoice as InvoiceRow, { paymentRef: row.paymentRef });
      expect(Buffer.from(a.slice(0, 5)).toString()).toBe("%PDF-"); expect(a.length).toBeGreaterThan(1500);
      expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    }
  });
  it("financialYearIst matches the stored fy", () => expect(financialYearIst(T0)).toBe("2026-27"));
});
