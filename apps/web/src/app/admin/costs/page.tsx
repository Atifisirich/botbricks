import Link from "next/link";
import { requirePlatformAdminSession } from "@/lib/session";
import { pool } from "@/lib/db";
import { Page, btn, btnGhost, cardCls, inputCls, labelCls, th, type SP } from "@/lib/auth/ui";
import { costSummary, parseCostParams, perMinute, voiceRates } from "@/lib/billing/call-costs";

export const dynamic = "force-dynamic";
export const metadata = { title: "Cost per minute" };

const rs = (p: number | null) => (p === null ? "–" : `₹${(p / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const mins = (s: number) => (s / 60).toLocaleString("en-IN", { maximumFractionDigits: 0 });
const NAME = { plivo: "Plivo", sarvam: "Sarvam" } as const;
const num = "py-2 pr-3 text-right tabular-nums";
const thr = `${th} !text-right`;

export default async function CostsPage({ searchParams }: { searchParams: SP }) {
  await requirePlatformAdminSession();   // layouts are not re-run on client navigation: every page checks itself
  const range = parseCostParams(await searchParams);
  const [rates, { all, businesses }, tenants] = await Promise.all([
    voiceRates(), costSummary(range),
    pool.query("select id, name from tenants order by name").then(r => r.rows as { id: string; name: string }[]),
  ]);
  const qs = new URLSearchParams({ from: range.from, to: range.to, ...(range.tenantId ? { tenant: range.tenantId } : {}) }).toString();
  return (
    <Page nav={false} title="Cost per minute" subtitle="What one minute of calling costs you. Rupees, before 18% GST.">
      <div className="grid gap-4 sm:grid-cols-2">{rates.map(r => (
        <section key={r.engine} className={cardCls} aria-label={`${NAME[r.engine]} voices`}>
          <h2 className="font-medium">With {NAME[r.engine]} voices</h2>
          <p className="mt-2 text-4xl font-semibold tabular-nums">{rs(r.perMinute)}<span className="ml-1 text-base font-normal text-slate-500">a minute</span></p>
          <dl className="mt-3 space-y-1 border-t pt-3 text-sm">
            {([["Phone line (Plivo)", r.phone], [`Voice (${NAME[r.engine]})`, r.voice], ["Listening and thinking (Sarvam)", r.brain]] as const).map(([k, v]) =>
              <div key={k} className="flex justify-between gap-3"><dt className="text-slate-600">{k}</dt><dd className="tabular-nums">{rs(v)}</dd></div>)}
          </dl>
          <p className="mt-3 text-sm">You pay Plivo <b>{rs(r.toPlivo)}</b> and Sarvam <b>{rs(r.toSarvam)}</b>.</p>
          <p className="mt-1 text-xs text-slate-500">{r.measured ? `Measured from ${r.calls} real calls of a minute or more.` : `Estimate. It becomes a measured figure after ${NAME[r.engine]} voices have made 5 calls of a minute or more.`}</p>
        </section>))}</div>
      <p className="mt-3 text-sm"><Link className="text-brand underline" href="/admin/providers">Choose Plivo or Sarvam for each business</Link></p>

      <section className={`${cardCls} mt-6`}><h2 className="mb-2 font-medium">What you spent</h2>
        <form method="get" className="mb-3 flex flex-wrap items-end gap-2 text-sm">
          <label><span className={labelCls}>From</span><input type="date" name="from" defaultValue={range.from} className={inputCls} /></label>
          <label><span className={labelCls}>To</span><input type="date" name="to" defaultValue={range.to} className={inputCls} /></label>
          <label><span className={labelCls}>Business</span>
            <select name="tenant" defaultValue={range.tenantId ?? ""} className={inputCls}><option value="">All businesses</option>{tenants.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <button className={btn}>Show</button>
          <a className={btnGhost} href={`/admin/costs/export?${qs}`}>Download every call (CSV)</a>
        </form>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th className={th}>Business</th><th className={th}>Voices now</th><th className={thr}>Minutes talked</th><th className={thr}>Cost a minute</th><th className={thr}>Your cost</th><th className={thr}>You charged</th><th className={thr}>Profit</th></tr></thead>
          <tbody>{businesses.map(b => <tr key={b.tenantId} className="border-t">
            <td className="py-2 pr-3"><Link className="text-brand underline" href={`/admin/tenants/${b.tenantId}`}>{b.name}</Link></td><td className="pr-3">{NAME[b.voices]}</td>
            <td className={num}>{mins(b.seconds)}</td><td className={num}>{rs(perMinute(b.costPaise, b.seconds))}</td><td className={num}>{rs(b.costPaise)}</td><td className={num}>{rs(b.chargedPaise)}</td>
            <td className={`${num} ${b.chargedPaise < b.costPaise ? "text-red-700" : ""}`}>{rs(b.chargedPaise - b.costPaise)}</td></tr>)}
            {businesses.length > 1 && <tr className="border-t font-semibold"><td className="py-2 pr-3">All</td><td /><td className={num}>{mins(all.seconds)}</td><td className={num}>{rs(perMinute(all.costPaise, all.seconds))}</td><td className={num}>{rs(all.costPaise)}</td><td className={num}>{rs(all.chargedPaise)}</td><td className={num}>{rs(all.chargedPaise - all.costPaise)}</td></tr>}
            {businesses.length === 0 && <tr><td colSpan={7} className="py-2 text-slate-500">No calls in these dates.</td></tr>}</tbody></table></div>
        <p className="mt-3 text-xs text-slate-500">"Cost a minute" here includes every short and unanswered-after-pickup call in these dates, so it can be higher than the figures above. Number rent and hosting are not included.</p>
      </section>
    </Page>
  );
}
