/**
 * Bills the platform owner raises for a business: the pack price (with any discount) or minutes used on credit.
 * A bill never adds wallet credit or starts a pack: the business already has both. Paying it only issues the tax invoice.
 */
import type { Gst } from "@botbricks/core";
import { withTx, type Db, type Queryable, type Tx } from "./db";
import { issueInvoice, sellerParty, type InvoiceParty, type InvoiceRow } from "./invoices";
import { financialYearIst, formatInr, gstFor, planPricePaise } from "./pure";
import { loadSettings } from "./settings";
import { addonPricePaise, getPack, numberPricesPaise } from "./subscriptions";

export interface BillLine { description: string; detail?: string; amountPaise: number }
export type BillKind = "pack" | "usage" | "credits" | "other";
export type BillStatus = "draft" | "sent" | "paid" | "cancelled";
export interface Bill {
  id: string; tenantId: string; number: string; kind: BillKind; status: BillStatus; title: string; lines: BillLine[];
  discountPaise: number; discountLabel: string | null; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; totalPaise: number;
  gstRatePct: number; rates: string[]; note: string | null; dueDate: string; periodFrom: string | null; periodTo: string | null;
  buyer: InvoiceParty; seller: InvoiceParty; remindEveryDays: number; lastRemindedAt: Date | null; sentAt: Date | null; paidAt: Date | null; paidHow: string | null;
  invoiceId: string | null; createdAt: Date;
}

/** A plain-English problem to show the person. */
export class BillError extends Error { override name = "UserError"; }

const COLUMNS = `id, tenant_id, number, kind, status, title, lines, discount_paise, discount_label, taxable_paise, cgst_paise, sgst_paise, igst_paise, total_paise,
  gst_rate_pct, rates, note, due_date::text as due_date, period_from::text as period_from, period_to::text as period_to, buyer, seller, remind_every_days,
  last_reminded_at, sent_at, paid_at, paid_how, invoice_id, created_at`;

const toBill = (r: any): Bill => ({
  id: r.id, tenantId: r.tenant_id, number: r.number, kind: r.kind, status: r.status, title: r.title, lines: r.lines,
  discountPaise: Number(r.discount_paise), discountLabel: r.discount_label, taxablePaise: Number(r.taxable_paise), cgstPaise: Number(r.cgst_paise),
  sgstPaise: Number(r.sgst_paise), igstPaise: Number(r.igst_paise), totalPaise: Number(r.total_paise), gstRatePct: Number(r.gst_rate_pct), rates: r.rates,
  note: r.note, dueDate: r.due_date, periodFrom: r.period_from, periodTo: r.period_to, buyer: r.buyer, seller: r.seller, remindEveryDays: r.remind_every_days,
  lastRemindedAt: r.last_reminded_at, sentAt: r.sent_at, paidAt: r.paid_at, paidHow: r.paid_how, invoiceId: r.invoice_id, createdAt: r.created_at,
});

/** Bills of one business, newest first. The business itself only ever sees what has been sent to it. */
export async function listBills(q: Queryable, tenantId: string, who: "owner" | "business"): Promise<Bill[]> {
  const r = await q.query<any>(`select ${COLUMNS} from bills where tenant_id=$1 ${who === "business" ? "and status in ('sent','paid')" : ""} order by created_at desc`, [tenantId]);
  return r.rows.map(toBill);
}
export async function getBill(q: Queryable, tenantId: string, billId: string, who: "owner" | "business"): Promise<Bill | null> {
  const r = await q.query<any>(`select ${COLUMNS} from bills where tenant_id=$1 and id=$2 ${who === "business" ? "and status in ('sent','paid')" : ""}`, [tenantId, billId]);
  return r.rows[0] ? toBill(r.rows[0]) : null;
}

/** The business's call prices as sentences, printed on its bills and Billing page. */
export async function callRates(q: Queryable, tenantId: string): Promise<string[]> {
  const rc = (await q.query<{ rate_paise: string | number }>(
    `select r.rate_paise from rate_cards r join products p on p.id=r.product_id where p.slug='calling' and (r.tenant_id=$1 or r.tenant_id is null) and r.pack_id is null
     order by (r.tenant_id is null) limit 1`, [tenantId])).rows[0];
  const rate = Number(rc?.rate_paise ?? 700);
  const short = (await q.query<{ value: { seconds: number; paise: number } }>("select value from platform_settings where key=$1", [`short_call:${tenantId}`])).rows[0]?.value;
  return [
    `${formatInr(rate)} per minute + GST, counted in full minutes.`,
    // The stored rule means "under N seconds"; in words that is "N-1 seconds or less".
    ...(short && short.seconds > 1 ? [`Answered calls of ${short.seconds - 1} seconds or less: ${formatInr(short.paise)} + GST.`] : []),
    "Unanswered calls and test calls are free.",
  ];
}

export interface UsageRow { name: string; calls: number; minutes: number; amountPaise: number }
export interface UsageSummary { rows: UsageRow[]; usedPaise: number; toppedUpPaise: number }
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Charged calls between two IST dates (both included), by campaign. Free and test calls are left out entirely. */
export async function usageSummary(q: Queryable, tenantId: string, from: string, to: string): Promise<UsageSummary> {
  if (!DATE.test(from) || !DATE.test(to) || from > to) throw new BillError("Choose a valid period.");
  const span = `created_at >= ($2::date::timestamp at time zone 'Asia/Kolkata') and created_at < (($3::date + 1)::timestamp at time zone 'Asia/Kolkata')`;
  const r = await q.query<any>(
    `select coalesce(c.name, 'Other calls') as name, count(*)::int as calls, sum(u.billed_units)::float as minutes, sum(u.amount_paise)::float as amount
       from (select conversation_id, billed_units, amount_paise from usage_records where tenant_id=$1 and amount_paise>0 and ${span}) u
       left join conversations v on v.id=u.conversation_id left join campaigns c on c.id=v.campaign_id
      where coalesce(c.is_test,false)=false group by 1 order by 4 desc`, [tenantId, from, to]);
  const paid = await q.query<{ n: string | number }>(`select coalesce(sum(amount_paise),0) as n from wallet_transactions where tenant_id=$1 and kind='topup' and ${span}`, [tenantId, from, to]);
  const rows = r.rows.map((x: any) => ({ name: x.name as string, calls: x.calls as number, minutes: Number(x.minutes), amountPaise: Math.round(Number(x.amount)) }));
  return { rows, usedPaise: rows.reduce((a, x) => a + x.amountPaise, 0), toppedUpPaise: Number(paid.rows[0]?.n ?? 0) };
}

export interface BillTerms { dueDate: string; discountPaise?: number; discountLabel?: string | null; note?: string | null; remindEveryDays?: number; createdBy?: string | null }

async function insertBill(c: Tx, tenantId: string, i: BillTerms & { kind: BillKind; title: string; lines: BillLine[]; periodFrom?: string | null; periodTo?: string | null; subscriptionId?: string | null; now: Date }): Promise<Bill> {
  const s = await loadSettings(c);
  if (!DATE.test(i.dueDate)) throw new BillError("Choose a due date.");
  const discount = i.discountPaise ?? 0, remind = i.remindEveryDays ?? 3;
  const gross = i.lines.reduce((a, l) => a + l.amountPaise, 0);
  if (!Number.isInteger(discount) || discount < 0) throw new BillError("The discount cannot be negative.");
  if (discount >= gross) throw new BillError("The discount must be less than the amount.");
  if (!Number.isInteger(remind) || remind < 0 || remind > 90) throw new BillError("Reminders: enter 0 (off) to 90 days.");
  const t = (await c.query<{ name: string; gstin: string | null; state_code: string | null; address: string | null; billing_email: string | null }>(
    "select name,gstin,state_code,address,billing_email from tenants where id=$1", [tenantId])).rows[0];
  if (!t) throw new BillError("Unknown business.");
  const buyerState = t.state_code || s.stateCode;
  const taxable = gross - discount;
  // Without a GSTIN of our own, GST must not be charged.
  const gst: Gst = s.gstin ? gstFor(taxable, s.stateCode, buyerState, s.gstRatePct) : { taxablePaise: taxable, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, totalPaise: taxable };
  const fy = financialYearIst(i.now);
  const seq = (await c.query<{ n: number }>("select next_invoice_seq($1) as n", [`PF-${fy}`])).rows[0]!.n;
  const r = await c.query<any>(
    `insert into bills(tenant_id,number,kind,title,lines,discount_paise,discount_label,taxable_paise,cgst_paise,sgst_paise,igst_paise,total_paise,gst_rate_pct,rates,note,due_date,period_from,period_to,subscription_id,buyer,seller,remind_every_days,created_by,created_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24) returning ${COLUMNS}`,
    [tenantId, `PF/${fy}/${String(seq).padStart(4, "0")}`, i.kind, i.title, JSON.stringify(i.lines), discount, discount ? (i.discountLabel?.trim() || "Discount") : null,
      taxable, gst.cgstPaise, gst.sgstPaise, gst.igstPaise, gst.totalPaise, s.gstRatePct, JSON.stringify(await callRates(c, tenantId)), i.note?.trim() || null, i.dueDate,
      i.periodFrom ?? null, i.periodTo ?? null, i.subscriptionId ?? null,
      JSON.stringify({ name: t.name, gstin: t.gstin, address: t.address, stateCode: buyerState, email: t.billing_email }), JSON.stringify(sellerParty(s)), remind, i.createdBy ?? null, i.now]);
  return toBill(r.rows[0]);
}

/** A draft bill for a pack the business already has. */
export async function createPackBill(db: Db, tenantId: string, subscriptionId: string, terms: BillTerms, now = new Date()): Promise<Bill> {
  return withTx(db, async (c) => {
    const sub = (await c.query<any>(
      `select s.*, p.name as product_name from tenant_subscriptions s join products p on p.id=s.product_id where s.tenant_id=$1 and s.id=$2 for update of s`, [tenantId, subscriptionId])).rows[0];
    if (!sub) throw new BillError("Choose a pack this business has.");
    const open = (await c.query<{ number: string }>("select number from bills where subscription_id=$1 and status<>'cancelled'", [subscriptionId])).rows[0];
    if (open) throw new BillError(`This pack is already on ${open.number}. Cancel that one first.`);
    const pack = (await getPack(c, sub.pack_id))!;
    const price = planPricePaise({ packPricePaise: Number(pack.price_paise), extraAgents: sub.extra_agents, addonPricePaise: await addonPricePaise(c, sub.product_id),
      numbers: { included: pack.included_numbers ?? 0, extraLandlines: sub.extra_landlines ?? 0, mobiles: sub.mobile_numbers ?? 0 }, numberPrices: await numberPricesPaise(c, sub.product_id) });
    const ent = (await c.query<any>("select max_active_agents, max_users, max_concurrent, max_landlines, max_mobiles from entitlements where tenant_id=$1 and product_id=$2", [tenantId, sub.product_id])).rows[0];
    const own = (await c.query<any>("select value from platform_settings where key=$1", [`concurrency:${tenantId}`])).rows[0]?.value;
    const day = (d: Date) => new Date(d).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
    const detail = [ent ? `${ent.max_active_agents} agents, ${ent.max_users} users, ${(ent.max_landlines ?? 0) + (ent.max_mobiles ?? 0)} phone number(s), ${typeof own === "number" ? own : ent.max_concurrent} calls at the same time.` : "",
      `${day(sub.starts_at)} to ${day(sub.ends_at)}. Call minutes are not included.`].filter(Boolean).join(" ");
    return insertBill(c, tenantId, { ...terms, kind: "pack", title: `${sub.product_name}: ${pack.name} pack`, subscriptionId, now,
      lines: [{ description: `${sub.product_name}, ${pack.name} pack, 1 year`, detail, amountPaise: price }] });
  });
}

/** A draft bill for calls made in a period, less anything already paid by top-up in that period. */
export async function createUsageBill(db: Db, tenantId: string, from: string, to: string, terms: BillTerms, now = new Date()): Promise<Bill> {
  return withTx(db, async (c) => {
    await c.query("select 1 from tenants where id=$1 for update", [tenantId]);
    const u = await usageSummary(c, tenantId, from, to);
    const open = (await c.query<{ number: string }>(
      "select number from bills where tenant_id=$1 and kind='usage' and status<>'cancelled' and period_from <= $3::date and period_to >= $2::date", [tenantId, from, to])).rows[0];
    if (open) throw new BillError(`Some of these days are already on ${open.number}. Choose other dates or cancel that one.`);
    if (!u.usedPaise) throw new BillError("No charged calls in this period.");
    const lines: BillLine[] = u.rows.map(x => ({ description: x.name, detail: `${x.calls} call${x.calls === 1 ? "" : "s"}, ${x.minutes} minute${x.minutes === 1 ? "" : "s"}`, amountPaise: x.amountPaise }));
    const prepaid = Math.min(u.toppedUpPaise, u.usedPaise);
    if (prepaid) lines.push({ description: "Less: already paid by top-up", amountPaise: -prepaid });
    if (u.usedPaise - prepaid <= 0) throw new BillError("These calls were already paid for by top-ups.");
    const d = (x: string) => new Date(`${x}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
    return insertBill(c, tenantId, { ...terms, kind: "usage", title: `Calls used, ${d(from)} to ${d(to)}`, lines, periodFrom: from, periodTo: to, now });
  });
}

/** Credits (1 credit = Rs 1) the platform gave by hand and has not billed yet. */
export async function unbilledGivenCreditsPaise(q: Queryable, tenantId: string): Promise<number> {
  const given = Number((await q.query<any>("select coalesce(sum(amount_paise),0) as n from wallet_transactions where tenant_id=$1 and kind='adjustment' and amount_paise>0", [tenantId])).rows[0].n);
  const billed = Number((await q.query<any>("select coalesce(sum(taxable_paise + discount_paise),0) as n from bills where tenant_id=$1 and kind='credits' and status<>'cancelled'", [tenantId])).rows[0].n);
  return Math.max(0, given - billed);
}

/** A draft bill for credits already given to the business: they pay for them now. No new credit is added when it is paid. */
export async function createCreditsBill(db: Db, tenantId: string, terms: BillTerms, now = new Date()): Promise<Bill> {
  return withTx(db, async (c) => {
    await c.query("select 1 from tenants where id=$1 for update", [tenantId]);
    const amount = await unbilledGivenCreditsPaise(c, tenantId);
    if (!amount) throw new BillError("There are no given credits waiting for an invoice.");
    const n = (paise: number) => (paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 });
    const tot = (await c.query<any>("select coalesce(sum(amount_paise) filter (where kind='adjustment' and amount_paise>0),0) as given, coalesce(sum(amount_paise) filter (where kind='topup'),0) as added from wallet_transactions where tenant_id=$1", [tenantId])).rows[0];
    const balance = Number((await c.query<any>("select balance_paise from wallets where tenant_id=$1", [tenantId])).rows[0]?.balance_paise ?? 0);
    const given = Number(tot.given), spent = Math.max(0, given + Number(tot.added) - balance);
    const summary = `Given in advance by BotBricks: ${n(given)} credits. Used so far on calls and messages: ${n(spent)} credits. Still in your wallet: ${n(balance)} credits.`;
    return insertBill(c, tenantId, { ...terms, kind: "credits", title: "Credits given to your wallet in advance", note: terms.note?.trim() || `You are asked to pay for the credits given to you in advance. ${summary} Paying adds no new credit; it settles the credits already given.`,
      lines: [{ description: `${n(amount)} credits given in advance (1 credit = ₹1)`, detail: summary, amountPaise: amount }], now });
  });
}

/** Draft -> sent: the business can now see and pay it. */
export async function sendBill(q: Queryable, tenantId: string, billId: string, now = new Date()): Promise<Bill> {
  const r = await q.query<any>(`update bills set status='sent', sent_at=$3, last_reminded_at=$3 where tenant_id=$1 and id=$2 and status='draft' returning ${COLUMNS}`, [tenantId, billId, now]);
  if (!r.rows[0]) throw new BillError("Only a draft can be sent.");
  return toBill(r.rows[0]);
}
export async function cancelBill(q: Queryable, tenantId: string, billId: string): Promise<void> {
  const r = await q.query("update bills set status='cancelled' where tenant_id=$1 and id=$2 and status in ('draft','sent')", [tenantId, billId]);
  if (!r.rowCount) throw new BillError("A paid bill cannot be cancelled.");
}
export async function setBillReminder(q: Queryable, tenantId: string, billId: string, everyDays: number): Promise<void> {
  if (!Number.isInteger(everyDays) || everyDays < 0 || everyDays > 90) throw new BillError("Reminders: enter 0 (off) to 90 days.");
  await q.query("update bills set remind_every_days=$3 where tenant_id=$1 and id=$2", [tenantId, billId, everyDays]);
}

/** Sent, unpaid bills whose next reminder is due. */
export async function dueBillReminders(q: Queryable, now: Date): Promise<Bill[]> {
  const r = await q.query<any>(`select ${COLUMNS} from bills where status='sent' and remind_every_days>0
    and coalesce(last_reminded_at, sent_at) <= $1::timestamptz - make_interval(days => remind_every_days) + interval '6 hours'`, [now]);
  return r.rows.map(toBill);
}
export async function markBillReminded(q: Queryable, billId: string, now = new Date()): Promise<void> {
  await q.query("update bills set last_reminded_at=$2 where id=$1", [billId, now]);
}

/**
 * Money received for a bill: mark it paid and issue the tax invoice, once. MUST run inside a transaction.
 * A second payment for an already-paid bill gets the same invoice back (that money is to be refunded).
 */
export async function payBill(c: Tx, billId: string, how: string, paymentId: string | null, now: Date): Promise<InvoiceRow> {
  const r = await c.query<any>(`select ${COLUMNS} from bills where id=$1 for update`, [billId]);
  if (!r.rows[0]) throw new BillError("Bill not found.");
  const b = toBill(r.rows[0]);
  if (b.status === "paid") {
    console.error(`Bill ${b.number} was paid twice; refund the second payment.`);
    return (await c.query<InvoiceRow>("select * from invoices where id=$1", [b.invoiceId])).rows[0]!;
  }
  const s = await loadSettings(c);
  const lines = [...b.lines, ...(b.discountPaise ? [{ description: b.discountLabel ?? "Discount", amountPaise: -b.discountPaise }] : [])]
    .map(l => ({ description: l.description, sac: s.sacCode, taxablePaise: l.amountPaise }));
  const invoice = await issueInvoice(c, {
    tenantId: b.tenantId, kind: "other", paymentId, gstRatePct: b.gstRatePct, sac: s.sacCode, now, description: b.title, lines, buyer: b.buyer, seller: b.seller,
    gst: { taxablePaise: b.taxablePaise, cgstPaise: b.cgstPaise, sgstPaise: b.sgstPaise, igstPaise: b.igstPaise, totalPaise: b.totalPaise },
  });
  await c.query("update bills set status='paid', paid_at=$2, paid_how=$3, invoice_id=$4 where id=$1", [b.id, now, how, invoice.id]);
  return invoice;
}

/** The owner records money received outside Razorpay (bank transfer, UPI, cheque). */
export async function markBillPaid(db: Db, tenantId: string, billId: string, how: string, now = new Date()): Promise<void> {
  const note = how.trim();
  if (!note) throw new BillError("Say how it was paid, for example the bank or UPI reference.");
  await withTx(db, async (c) => {
    const ok = await c.query("select 1 from bills where tenant_id=$1 and id=$2 and status in ('sent','draft') for update", [tenantId, billId]);
    if (!ok.rowCount) throw new BillError("This bill is already paid or cancelled.");
    await payBill(c, billId, note, null, now);
  });
}
