import Link from "next/link";
import { notFound } from "next/navigation";
import { callRates, listBills, unbilledGivenCreditsPaise, usageSummary, type Bill } from "@botbricks/billing";
import Tabs from "@/components/Tabs";
import { GST_STATES, isUuid } from "@/lib/auth/common";
import { dateIst, formatInr } from "@/lib/billing/format";
import { pool } from "@/lib/db";
import { requirePlatformAdminSession } from "@/lib/session";
import { Banner } from "../../../../agents/ui";
import { businessTabs } from "../../business-tabs";
import { cancelBillAction, createCreditsBillAction, createPackBillAction, createUsageBillAction, markBillPaidAction, saveClientDetailsAction, sendBillAction, setBillReminderAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Invoices" };

const istDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);
const BADGE: Record<Bill["status"], string> = { draft: "badge-slate", sent: "badge-amber", paid: "badge-green", cancelled: "badge-red" };
const LABEL: Record<Bill["status"], string> = { draft: "Draft", sent: "Waiting for payment", paid: "Paid", cancelled: "Cancelled" };

function Field({ label, name, ...rest }: { label: string; name: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return <label className="block"><span className="label">{label}</span><input name={name} className="input" {...rest} /></label>;
}
function Terms({ due }: { due: string }) {
  return <>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Discount in ₹ (before GST)" name="discount" inputMode="decimal" placeholder="0" />
      <Field label="Name of the discount" name="discountLabel" placeholder="Introductory offer" />
      <Field label="Pay by" name="dueDate" type="date" required defaultValue={due} />
      <Field label="Remind every N days (0 = off)" name="remind" type="number" min={0} max={90} defaultValue={3} />
    </div>
    <Field label="Note on the invoice (optional)" name="note" />
  </>;
}

export default async function InvoicesPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams, requirePlatformAdminSession()]);
  if (!isUuid(id)) notFound();
  const t = (await pool.query("select name, address, gstin, state_code, billing_email from tenants where id=$1", [id])).rows[0];
  if (!t) notFound();
  const now = new Date(), today = istDay(now), due = istDay(new Date(now.getTime() + 7 * 86_400_000));
  const first = (await pool.query("select min(created_at) as d from usage_records where tenant_id=$1 and amount_paise>0", [id])).rows[0]?.d as Date | null;
  const lastBilled = (await pool.query("select (max(period_to) + 1)::text as d from bills where tenant_id=$1 and kind='usage' and status<>'cancelled'", [id])).rows[0]?.d as string | null;
  const from = lastBilled ?? (first ? istDay(new Date(first)) : today);
  const [bills, rates, subs, usage] = await Promise.all([
    listBills(pool as never, id, "owner"), callRates(pool as never, id),
    pool.query(`select s.id, p.name as product, k.name as pack, k.price_paise::float as price, s.starts_at from tenant_subscriptions s join products p on p.id=s.product_id join packs k on k.id=s.pack_id
      where s.tenant_id=$1 and s.status='active' and not exists (select 1 from bills b where b.subscription_id=s.id and b.status<>'cancelled') order by s.starts_at desc`, [id]).then(r => r.rows),
    from <= today ? usageSummary(pool as never, id, from, today) : null,
  ]);
  const unbilledCredits = await unbilledGivenCreditsPaise(pool as never, id);
  const hidden = <input type="hidden" name="tenantId" value={id} />;
  return (
    <main className="page max-w-5xl space-y-5">
      <div>
        <Link href="/studio/businesses" className="text-sm text-brand">← Businesses</Link>
        <h1 className="page-title mt-2">{t.name}</h1>
        <p className="page-sub">Invoices and billing details</p>
        <Banner msg={sp.ok} error={sp.error} />
      </div>
      <Tabs label="About this business" tabs={businessTabs(id, true)} current={`/studio/businesses/${id}/invoices`} />

      <section className="card">
        <h2 className="card-title">Invoices</h2>
        {bills.length === 0 && <p className="mt-1 text-sm text-slate-600">None yet. Make one below.</p>}
        <ul className="mt-2 divide-y divide-slate-100">{bills.map(b => (
          <li key={b.id} className="space-y-2 py-4 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><p className="font-semibold">{b.number} <span className={BADGE[b.status]}>{LABEL[b.status]}</span></p><p>{b.title}</p>
                <p className="text-xs text-slate-500">Pay by {dateIst(new Date(b.dueDate))}{b.discountPaise ? `, discount ${formatInr(b.discountPaise)}` : ""}{b.paidHow ? `, paid by ${b.paidHow}` : ""}</p></div>
              <div className="text-right"><p className="text-lg font-semibold tabular-nums">{formatInr(b.totalPaise)}</p>
                <a className="text-brand underline" href={`/studio/businesses/${id}/invoices/${b.id}`}>PDF</a></div>
            </div>
            {(b.status === "draft" || b.status === "sent") && <div className="flex flex-wrap items-end gap-2">
              {b.status === "draft" && <form action={sendBillAction}>{hidden}<input type="hidden" name="billId" value={b.id} /><button className="btn-primary">Send to business</button></form>}
              <form action={markBillPaidAction} className="flex flex-wrap gap-2">{hidden}<input type="hidden" name="billId" value={b.id} />
                <input name="how" className="input w-56" placeholder="Bank or UPI reference" aria-label="How it was paid" required /><button className="btn-secondary">Mark paid</button></form>
              <form action={setBillReminderAction} className="flex gap-2">{hidden}<input type="hidden" name="billId" value={b.id} />
                <input name="remind" type="number" min={0} max={90} defaultValue={b.remindEveryDays} className="input w-20" aria-label="Remind every N days, 0 is off" /><button className="btn-secondary">Save reminder days</button></form>
              <form action={cancelBillAction}>{hidden}<input type="hidden" name="billId" value={b.id} /><button className="btn-secondary">Cancel</button></form>
            </div>}
          </li>))}</ul>
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="card">
          <h2 className="card-title">New pack invoice</h2>
          {subs.length === 0 ? <p className="mt-1 text-sm text-slate-600">No pack is waiting for an invoice.</p> :
            <form action={createPackBillAction} className="mt-3 space-y-3">{hidden}
              <label className="block"><span className="label">Pack</span><select name="subscriptionId" className="input">{subs.map(s => <option key={s.id} value={s.id}>{s.product}: {s.pack}, {formatInr(s.price)}, from {dateIst(s.starts_at)}</option>)}</select></label>
              <Terms due={due} />
              <button className="btn-primary">Make draft</button>
            </form>}
        </section>
        <section className="card">
          <h2 className="card-title">New credits invoice</h2>
          <p className="mt-1 text-sm text-slate-600">Credits you gave by hand and have not billed: {formatInr(unbilledCredits)} ({(unbilledCredits / 100).toLocaleString("en-IN")} credits). GST is added.</p>
          {unbilledCredits > 0 && <form action={createCreditsBillAction} className="mt-3 space-y-3">{hidden}
            <Terms due={due} />
            <button className="btn-primary">Make draft</button>
          </form>}
        </section>
        <section className="card">
          <h2 className="card-title">New minutes invoice</h2>
          {usage && <p className="mt-1 text-sm text-slate-600">Not yet billed: {formatInr(usage.usedPaise)} of calls{usage.toppedUpPaise ? `, less ${formatInr(Math.min(usage.toppedUpPaise, usage.usedPaise))} paid by top-up` : ""}. GST is added.</p>}
          <form action={createUsageBillAction} className="mt-3 space-y-3">{hidden}
            <div className="grid gap-3 sm:grid-cols-2"><Field label="From" name="from" type="date" required defaultValue={from <= today ? from : today} /><Field label="To" name="to" type="date" required defaultValue={today} /></div>
            <Terms due={due} />
            <button className="btn-primary">Make draft</button>
          </form>
        </section>
      </div>

      <section className="card">
        <h2 className="card-title">Billing details printed on their invoices</h2>
        <form action={saveClientDetailsAction} className="mt-3 space-y-3">{hidden}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Business name" name="name" defaultValue={t.name} required />
            <Field label="Billing email" name="billingEmail" type="email" defaultValue={t.billing_email ?? ""} />
            <Field label="GSTIN (if they have one)" name="gstin" defaultValue={t.gstin ?? ""} />
            <label className="block"><span className="label">State</span><select name="stateCode" className="input" defaultValue={t.state_code ?? "36"}>{Object.entries(GST_STATES).map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></label>
          </div>
          <label className="block"><span className="label">Address</span><textarea name="address" className="input" rows={3} defaultValue={t.address ?? ""} /></label>
          <button className="btn-primary">Save details</button>
        </form>
        <p className="mt-3 text-xs text-slate-500">Call prices printed on invoices: {rates.join(" ")}</p>
      </section>
    </main>
  );
}
