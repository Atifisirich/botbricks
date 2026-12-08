import Link from "next/link";
import { requirePlatformAdminSession } from "@/lib/session";
import { pool } from "@/lib/db";
import { Page, btn, btnGhost, cardCls, inputCls, labelCls, one, th, type SP } from "@/lib/auth/ui";
import { callLog, costSummary, parseCostParams, perCall, perMinute } from "@/lib/billing/call-costs";
import { dateTimeIst } from "@/lib/billing/format";

export const dynamic = "force-dynamic";
export const metadata = { title: "Call costs" };

const PAGE = 100;
/** Costs are often a few paise, so always two decimals. */
const rs = (p: number | null) => (p === null ? "–" : `₹${(p / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const mins = (s: number) => (s / 60).toLocaleString("en-IN", { maximumFractionDigits: 1 });
const length = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const engine = (v: string | null) => (v === "sarvam" ? "Sarvam" : v === "plivo" ? "Plivo" : "–");
const num = "py-1 pr-3 text-right tabular-nums";
const thr = `${th} !text-right`;

export default async function CallCostsPage({ searchParams }: { searchParams: SP }) {
  await requirePlatformAdminSession();   // layouts are not re-run on client navigation: every page checks itself
  const sp = await searchParams;
  const range = parseCostParams(sp);
  const page = Math.max(1, Math.trunc(Number(one(sp.page))) || 1);
  const [{ all, businesses }, calls, tenants] = await Promise.all([
    costSummary(range), callLog(range, PAGE, (page - 1) * PAGE),
    pool.query("select id, name from tenants order by name").then(r => r.rows as { id: string; name: string }[]),
  ]);
  const qs = new URLSearchParams({ from: range.from, to: range.to, ...(range.tenantId ? { tenant: range.tenantId } : {}) }).toString();
  const profit = all.chargedPaise - all.costPaise;
  const cards: [string, string, string][] = [
    ["Your cost", rs(all.costPaise), `${all.calls.toLocaleString("en-IN")} ${all.calls === 1 ? "call" : "calls"} · ${mins(all.seconds)} minutes`],
    ["Average per call", rs(perCall(all)), "Your cost"],
    ["Average per minute", rs(perMinute(all.costPaise, all.seconds)), "Your cost"],
    ["Sarvam", rs(all.splitCalls ? all.sarvamPaise : null), `${rs(perMinute(all.sarvamPaise, all.splitSeconds))} a minute`],
    ["Plivo", rs(all.splitCalls ? all.plivoPaise : null), `${rs(perMinute(all.plivoPaise, all.splitSeconds))} a minute`],
    ["You charged", rs(all.chargedPaise), `Profit ${rs(profit)}`],
  ];
  return (
    <Page nav={false} title="Call costs" subtitle="What each call costs you, and what you charged for it. All amounts in rupees, GST not included.">
      <form method="get" className="mb-4 flex flex-wrap items-end gap-2 text-sm">
        <label><span className={labelCls}>From</span><input type="date" name="from" defaultValue={range.from} className={inputCls} /></label>
        <label><span className={labelCls}>To</span><input type="date" name="to" defaultValue={range.to} className={inputCls} /></label>
        <label><span className={labelCls}>Business</span>
          <select name="tenant" defaultValue={range.tenantId ?? ""} className={inputCls}><option value="">All businesses</option>{tenants.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <button className={btn}>Show</button>
        <a className={btnGhost} href={`/admin/costs/export?${qs}`}>Download all calls (CSV)</a>
      </form>

      <dl className="grid gap-3 sm:grid-cols-3">{cards.map(([k, v, sub]) => (
        <div key={k} className={cardCls}><dt className="text-xs text-slate-500">{k}</dt><dd className="mt-1 text-2xl font-semibold tabular-nums">{v}</dd><dd className="mt-1 text-xs text-slate-500">{sub}</dd></div>))}</dl>
      {all.splitCalls < all.calls && <p className="mt-2 text-xs text-slate-600">The Sarvam and Plivo figures cover {all.splitCalls} of {all.calls} calls. Older calls saved only the total.</p>}

      <section className={`${cardCls} mt-4`}><h2 className="mb-2 font-medium">By business</h2>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th className={th}>Business</th><th className={th}>Voices now</th><th className={thr}>Calls</th><th className={thr}>Minutes</th><th className={thr}>Sarvam</th><th className={thr}>Plivo</th><th className={thr}>Your cost</th><th className={thr}>Per call</th><th className={thr}>Per minute</th><th className={thr}>Charged</th><th className={thr}>Profit</th></tr></thead>
          <tbody>{businesses.map(b => <tr key={b.tenantId} className="border-t">
            <td className="py-1 pr-3"><Link className="text-brand underline" href={`/admin/tenants/${b.tenantId}`}>{b.name}</Link></td><td className="pr-3">{engine(b.voices)}</td>
            <td className={num}>{b.calls}</td><td className={num}>{mins(b.seconds)}</td><td className={num}>{rs(b.splitCalls ? b.sarvamPaise : null)}</td><td className={num}>{rs(b.splitCalls ? b.plivoPaise : null)}</td>
            <td className={num}>{rs(b.costPaise)}</td><td className={num}>{rs(perCall(b))}</td><td className={num}>{rs(perMinute(b.costPaise, b.seconds))}</td><td className={num}>{rs(b.chargedPaise)}</td>
            <td className={`${num} ${b.chargedPaise < b.costPaise ? "text-red-700" : ""}`}>{rs(b.chargedPaise - b.costPaise)}</td></tr>)}
            {businesses.length === 0 && <tr><td colSpan={11} className="py-2 text-slate-500">No calls in these dates.</td></tr>}</tbody></table></div></section>

      <section className={`${cardCls} mt-4`}><h2 className="mb-2 font-medium">Every call</h2>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th className={th}>Time</th><th className={th}>Business</th><th className={th}>Number</th><th className={th}>Result</th><th className={thr}>Length</th><th className={th}>Voices</th><th className={thr}>Listening</th><th className={thr}>Speaking</th><th className={thr}>AI</th><th className={thr}>Phone line</th><th className={thr}>Sarvam</th><th className={thr}>Plivo</th><th className={thr}>Your cost</th><th className={thr}>Charged</th></tr></thead>
          <tbody>{calls.map((c, i) => <tr key={i} className="whitespace-nowrap border-t">
            <td className="py-1 pr-3">{dateTimeIst(c.at)}</td><td className="pr-3">{c.business}</td><td className="pr-3 font-mono">{c.phone}</td><td className="pr-3">{c.status.replace(/_/g, " ")}</td>
            <td className={num}>{length(c.seconds)}</td><td className="pr-3">{engine(c.voices)}</td><td className={num}>{rs(c.sttPaise)}</td><td className={num}>{rs(c.voicePaise)}</td><td className={num}>{rs(c.aiPaise)}</td><td className={num}>{rs(c.phonePaise)}</td>
            <td className={num}>{rs(c.sarvamPaise)}</td><td className={num}>{rs(c.plivoPaise)}</td><td className={`${num} font-medium`}>{rs(c.costPaise)}</td><td className={num}>{rs(c.chargedPaise)}</td></tr>)}
            {calls.length === 0 && <tr><td colSpan={14} className="py-2 text-slate-500">No calls to show.</td></tr>}</tbody></table></div>
        <div className="mt-2 flex gap-3 text-sm">
          {page > 1 && <Link className="text-brand underline" href={`/admin/costs?${qs}&page=${page - 1}`}>Newer calls</Link>}
          {calls.length === PAGE && <Link className="text-brand underline" href={`/admin/costs?${qs}&page=${page + 1}`}>Older calls</Link>}
        </div></section>

      <p className="mt-4 text-xs text-slate-500">Worked out for each call from what it used (listening, speaking, AI and phone minutes) at the providers&apos; rates. Check it against the Sarvam and Plivo bills now and then. Monthly charges such as phone number rent and hosting are not included.</p>
    </Page>
  );
}
