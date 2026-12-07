import Link from "next/link";
import { loadProviderCosts, outstandingDues, totalsOf, upcomingRenewals } from "@botbricks/billing";
import { pool } from "@/lib/db";
import { getSession } from "@/lib/session";
import { GROUPS, parseFinanceParams, runFinance } from "@/lib/billing/finance-query";
import { dateIst, formatInr } from "@/lib/billing/format";

export const dynamic = "force-dynamic";
type SP = Promise<Record<string, string | string[] | undefined>>;
const pctText = (p: number | null) => (p === null ? "n/a" : `${p.toFixed(2)}%`);

export default async function FinancePage({ searchParams }: { searchParams: SP }) {
  const session = await getSession();
  if (!session.isPlatformAdmin) return <main className="mx-auto max-w-3xl p-6"><h1 className="text-xl font-semibold">Finance</h1><p className="mt-2 text-sm text-red-700">Super admin only.</p></main>;
  const sp = await searchParams;
  const { range, group, from, to } = parseFinanceParams(sp);
  const { rows, grouped } = await runFinance(range, group);
  const total = totalsOf(rows);
  const db = pool as never;
  const [dues, renewals, costs] = await Promise.all([outstandingDues(db), upcomingRenewals(db, new Date(), 60), loadProviderCosts(db)]);
  const qs = new URLSearchParams({ from, to, group }).toString();

  return (
    <main className="mx-auto max-w-6xl space-y-8 p-6">
      <header className="flex items-baseline justify-between"><h1 className="text-2xl font-semibold text-brand-dark">Finance</h1><Link href="/" className="text-sm text-brand underline">Home</Link></header>
      <form className="flex flex-wrap items-end gap-3 text-sm" method="get">
        <label className="flex flex-col">From<input type="date" name="from" defaultValue={from} className="rounded border px-2 py-1" /></label>
        <label className="flex flex-col">To<input type="date" name="to" defaultValue={to} className="rounded border px-2 py-1" /></label>
        <label className="flex flex-col">Group by<select name="group" defaultValue={group} className="rounded border px-2 py-1">{GROUPS.map(g => <option key={g.id} value={g.id}>{g.label}</option>)}</select></label>
        <button className="rounded bg-brand px-3 py-1.5 text-white">Apply</button>
        <a className="rounded border border-brand px-3 py-1.5 text-brand" href={`/admin/finance/export?${qs}`}>Download CSV</a>
      </form>
      <p className="text-xs text-slate-500">All amounts INR, GST excluded. Revenue = yearly pack payments + wallet usage deductions. Wallet top-ups are prepaid balance, not revenue. Gross margin = revenue minus provider cost. Dates are IST.</p>

      <section className="grid gap-3 sm:grid-cols-5">
        {[["Pack revenue", formatInr(total.packRevenuePaise)], ["Usage revenue", formatInr(total.usageRevenuePaise)], ["Provider cost", formatInr(total.providerCostPaise)],
          ["Gross margin", `${formatInr(total.grossMarginPaise)} (${pctText(total.grossMarginPct)})`], ["Minutes", total.minutes.toLocaleString("en-IN")]].map(([k, v]) => (
          <div key={k} className="rounded-lg border bg-white p-3 shadow-sm"><div className="text-xs text-slate-500">{k}</div><div className="font-semibold">{v}</div></div>))}
      </section>

      <section>
        <h2 className="mb-2 text-lg font-medium">By {GROUPS.find(g => g.id === group)!.label.toLowerCase()}</h2>
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b text-slate-500"><th className="py-1">{GROUPS.find(g => g.id === group)!.label}</th><th className="text-right">Pack</th><th className="text-right">Usage</th><th className="text-right">Revenue</th><th className="text-right">Provider cost</th><th className="text-right">Margin</th><th className="text-right">Margin %</th><th className="text-right">Minutes</th></tr></thead>
          <tbody>{grouped.map(g => <tr key={g.key} className="border-b"><td className="py-1">{g.label}</td><td className="text-right">{formatInr(g.packRevenuePaise)}</td><td className="text-right">{formatInr(g.usageRevenuePaise)}</td><td className="text-right">{formatInr(g.revenuePaise)}</td><td className="text-right">{formatInr(g.providerCostPaise)}</td><td className="text-right">{formatInr(g.grossMarginPaise)}</td><td className="text-right">{pctText(g.grossMarginPct)}</td><td className="text-right">{g.minutes.toLocaleString("en-IN")}</td></tr>)}
            {grouped.length === 0 && <tr><td colSpan={8} className="py-2 text-slate-500">No activity in this range.</td></tr>}</tbody></table></div>
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="min-w-0">
          <h2 className="mb-2 text-lg font-medium">Outstanding dues (negative wallets)</h2>
          <div className="overflow-x-auto"><table className="w-full text-left text-sm"><tbody>{dues.map(d => <tr key={d.tenantId} className="border-b"><td className="py-1">{d.tenantName}</td><td className="text-right text-red-700">{formatInr(d.duesPaise)}</td></tr>)}{dues.length === 0 && <tr><td className="py-2 text-slate-500">None.</td></tr>}</tbody></table></div>
        </div>
        <div className="min-w-0">
          <h2 className="mb-2 text-lg font-medium">Upcoming renewals (60 days)</h2>
          <div className="overflow-x-auto"><table className="w-full text-left text-sm"><tbody>{renewals.map(r => <tr key={`${r.tenantId}${r.productName}`} className="border-b"><td className="py-1">{r.tenantName}</td><td>{r.productName}: {r.packName}</td><td className="text-right">{dateIst(r.endsAt)} ({r.daysLeft}d)</td></tr>)}{renewals.length === 0 && <tr><td className="py-2 text-slate-500">None.</td></tr>}</tbody></table></div>
        </div>
      </section>

      <section>
        <h2 className="mb-2 text-lg font-medium">Provider cost reference (per unit)</h2>
        <p className="mb-1 text-xs text-slate-500">Editable in provider_configs. Used for margin estimates; actual cost is stored on each call.</p>
        <div className="overflow-x-auto"><table className="text-left text-sm"><tbody>{costs.map(c => <tr key={c.provider} className="border-b"><td className="py-1 pr-6">{c.provider}</td><td>{formatInr(c.costPerUnitPaise)}</td></tr>)}</tbody></table></div>
      </section>
    </main>
  );
}
