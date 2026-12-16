import { describe, it, expect, beforeAll, afterAll } from "vitest";
import pg from "pg";
import { execSync } from "node:child_process";
import { randomUUID as uuid } from "node:crypto";
import {
  createPackBill, createUsageBill, createCreditsBill, unbilledGivenCreditsPaise, sendBill, cancelBill, markBillPaid, listBills, getBill, startBillPayment, settlePayment, dueBillReminders, markBillReminded,
  renderBillPdf, renderInvoicePdf, getTenantInvoice, type BillingDeps,
} from "../src";
import { FakeRazorpay } from "./fake-razorpay";

const DB = "botbricks_bills_test";
const base = { host: "localhost", user: "postgres", password: process.env.PGPASSWORD ?? "postgres" };
const NOW = new Date("2026-12-15T06:00:00Z");
let pool: pg.Pool; let calling: string; let team: string;
const fake = new FakeRazorpay();
const deps = (): BillingDeps => ({ db: pool as any, provider: fake.provider(), clock: () => NOW });
const one = async (sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows[0];

/** A business with the Team pack already granted, Rs 5 a minute, and some calls. */
async function school() {
  const t = uuid();
  await pool.query("insert into tenants(id,name,state_code,address,billing_email) values ($1,$2,'36','1 School Rd','bill@example.com')", [t, `School-${t.slice(0, 6)}`]);
  const sub = (await one("insert into tenant_subscriptions(tenant_id,product_id,pack_id,starts_at,ends_at) values ($1,$2,$3,'2026-12-07','2027-12-07') returning id", [t, calling, team])).id as string;
  await pool.query("insert into wallets(tenant_id,balance_paise) values ($1,100000)", [t]);
  const call = (paise: number, at: string) => pool.query("insert into usage_records(tenant_id,product_id,unit,raw_seconds,billed_units,amount_paise,created_at) values ($1,$2,'minute',40,1,$3,$4)", [t, calling, paise, at]);
  await call(500, "2026-12-08T05:00:00Z"); await call(300, "2026-12-09T05:00:00Z"); await call(0, "2026-12-09T05:00:00Z");
  return { t, sub };
}
const terms = { dueDate: "2026-12-22" };

beforeAll(async () => {
  execSync(`bash scripts/db-reset.sh ${DB}`, { cwd: "../..", env: { ...process.env, PGPASSWORD: base.password }, stdio: "pipe" });
  pool = new pg.Pool({ ...base, database: DB, max: 10 });
  calling = (await one("select id from products where slug='calling'")).id;
  team = (await one("select id from packs where product_id=$1 and slug='team'", [calling])).id;
  await pool.query("update packs set price_paise=5500000 where id=$1", [team]);
  await pool.query("update platform_settings set value = value || '{\"gstin\":\"36ABFCA8886K1ZX\"}'::jsonb where key='billing'");
}, 120_000);
afterAll(async () => { await pool.end(); });

describe("bills", () => {
  it("discounts a pack before GST, hides drafts, and paying online gives an invoice without credit or a second pack", async () => {
    const { t, sub } = await school();
    const b = await createPackBill(pool as any, t, sub, { ...terms, discountPaise: 2000000, discountLabel: "Introductory offer" }, NOW);
    expect([b.number, b.taxablePaise, b.cgstPaise, b.sgstPaise, b.totalPaise]).toEqual(["PF/2026-27/0001", 3500000, 315000, 315000, 4130000]);
    expect(await listBills(pool as any, t, "business")).toHaveLength(0);
    await expect(createPackBill(pool as any, t, sub, terms, NOW)).rejects.toThrow(/already on/);
    expect((await startBillPayment(deps(), { tenantId: t, billId: b.id })).ok).toBe(false);
    await sendBill(pool as any, t, b.id, NOW);
    const other = await school();
    expect(await getBill(pool as any, other.t, b.id, "business")).toBeNull();
    expect((await startBillPayment(deps(), { tenantId: other.t, billId: b.id })).ok).toBe(false);

    const o = await startBillPayment(deps(), { tenantId: t, billId: b.id });
    if (!("orderId" in o)) throw new Error(JSON.stringify(o));
    expect(o.amountPaise).toBe(4130000);
    const p = fake.pay(o.orderId, "captured");
    const done = await settlePayment(deps(), o.orderId, p.id);
    const again = await settlePayment(deps(), o.orderId, p.id);
    expect(done.ok && again.ok).toBe(true);
    const paid = (await getBill(pool as any, t, b.id, "business"))!;
    expect(paid.status).toBe("paid");
    const inv = (await getTenantInvoice(pool as any, t, paid.invoiceId!))!.invoice;
    expect(Number(inv.total_paise)).toBe(4130000);
    expect(inv.lines.reduce((a, l) => a + l.taxablePaise, 0)).toBe(3500000);
    expect(Number((await one("select balance_paise from wallets where tenant_id=$1", [t])).balance_paise)).toBe(100000);
    expect(Number((await one("select count(*) as n from tenant_subscriptions where tenant_id=$1", [t])).n)).toBe(1);
    expect((await renderBillPdf(paid)).byteLength).toBeGreaterThan(1000);
    expect((await renderInvoicePdf(inv)).byteLength).toBeGreaterThan(1000);
  });

  it("bills charged calls once, takes off top-ups, and can be marked paid by hand", async () => {
    const { t } = await school();
    await pool.query("insert into wallet_transactions(tenant_id,amount_paise,kind,ref_type,ref_id,balance_after_paise,created_at) values ($1,200,'topup','payment',$2,0,'2026-12-08T05:00:00Z')", [t, uuid()]);
    const b = await createUsageBill(pool as any, t, "2026-12-07", "2026-12-14", terms, NOW);
    expect(b.taxablePaise).toBe(600);
    await expect(createUsageBill(pool as any, t, "2026-12-09", "2026-12-15", terms, NOW)).rejects.toThrow(/already on/);
    await expect(markBillPaid(pool as any, t, b.id, "  ", NOW)).rejects.toThrow(/how it was paid/);
    await markBillPaid(pool as any, t, b.id, "UPI 123", NOW);
    await expect(markBillPaid(pool as any, t, b.id, "UPI 123", NOW)).rejects.toThrow(/already paid/);
    await expect(cancelBill(pool as any, t, b.id)).rejects.toThrow(/cannot be cancelled/);
    expect(Number((await one("select count(*) as n from invoices where tenant_id=$1", [t])).n)).toBe(1);
  });

  it("bills credits already given, once, and adds no new credit when paid", async () => {
    const { t } = await school();
    await pool.query("insert into wallet_transactions(tenant_id,amount_paise,kind,ref_type,ref_id,balance_after_paise) values ($1,1021000,'adjustment','admin_adjustment',$2,0)", [t, uuid()]);
    expect(await unbilledGivenCreditsPaise(pool as any, t)).toBe(1021000);
    const b = await createCreditsBill(pool as any, t, terms, NOW);
    expect([b.kind, b.taxablePaise, b.totalPaise]).toEqual(["credits", 1021000, 1204780]);
    await expect(createCreditsBill(pool as any, t, terms, NOW)).rejects.toThrow(/no given credits/);
    await markBillPaid(pool as any, t, b.id, "UPI", NOW);
    expect(Number((await one("select balance_paise from wallets where tenant_id=$1", [t])).balance_paise)).toBe(100000);
  });

  it("reminds only unpaid sent bills, on the chosen rhythm", async () => {
    const { t, sub } = await school();
    const b = await createPackBill(pool as any, t, sub, { ...terms, remindEveryDays: 3 }, NOW);
    await sendBill(pool as any, t, b.id, NOW);
    const at = (days: number) => new Date(NOW.getTime() + days * 86_400_000);
    const ids = async (d: number) => (await dueBillReminders(pool as any, at(d))).map(x => x.id);
    expect(await ids(1)).not.toContain(b.id);
    expect(await ids(3)).toContain(b.id);
    await markBillReminded(pool as any, b.id, at(3));
    expect(await ids(4)).not.toContain(b.id);
    await cancelBill(pool as any, t, b.id);
    expect(await ids(10)).not.toContain(b.id);
  });
});
