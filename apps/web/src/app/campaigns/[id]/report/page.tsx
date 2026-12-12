import Link from "next/link";
import { notFound } from "next/navigation";
import { UNCLEAR } from "@botbricks/channels";
import { requireCtx } from "@/lib/campaigns/action";
import { getCampaign } from "@/lib/campaigns/service";
import { loadPeople, type Bucket, type Person } from "@/lib/dashboards/buckets";
import { loadCallStats } from "@/lib/dashboards/call-stats";
import PrintButton from "./PrintButton";
import { CallbackLog } from "../dashboard/CallsMade";

export const dynamic = "force-dynamic";
export const metadata = { title: "Campaign report" };

const day = (d: Date | null) => d ? new Date(d).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" }) : "-";
const stamp = (d: Date) => new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
const pct = (n: number, of: number) => of ? `${Math.round((n / of) * 100)}%` : "-";

/**
 * One page for management: how many people were called and how many calls that took (first calls, retries, call-backs),
 * what the people who answered said, why some cut the call, and who needs following up. Prints cleanly; the browser's
 * "Save as PDF" turns it into a file.
 */
export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { ctx, db } = await requireCtx();
  const c = await getCampaign(db, ctx.tenantId, id, ctx.branchIds);
  if (!c) notFound();
  const [{ people, buckets }, s, tenant] = await Promise.all([
    loadPeople(db, ctx.tenantId, c, ctx.branchIds),
    loadCallStats(db, ctx.tenantId, [c.id], ctx.branchIds),
    db.query("select name, exports_enabled from tenants where id=$1", [ctx.tenantId]),
  ]);
  const byKey = new Map(buckets.map(b => [b.key, b]));
  const label = (key: string) => key === "silent" ? "Cut early" : key === "dnc" ? "Do not call" : byKey.get(key)?.label ?? key.replace(/^o:/, "");

  // What the people who answered came to (their last answered call).
  const answered = people.filter(p => p.answered);
  const kind = (key: string) => key === "silent" ? "cut" : key === `o:${UNCLEAR}` ? "unclear"
    : byKey.get(key)?.group === "act" ? "yes" : byKey.get(key)?.group === "no" || key === "dnc" || key === "marked" ? "no" : "unclear";
  const split = (k: string) => {
    const mine = answered.filter(p => kind(p.answered!) === k);
    const parts = new Map<string, number>();
    for (const p of mine) parts.set(p.answered!, (parts.get(p.answered!) ?? 0) + 1);
    return { n: mine.length, parts: [...parts.entries()].sort((a, b) => b[1] - a[1]) };
  };
  const groups = [
    { k: "yes", title: "Interested" }, { k: "no", title: "Not interested or not for them" },
    { k: "cut", title: "Cut the call early" }, { k: "unclear", title: "Talked, no clear answer" },
  ].map(g => ({ ...g, ...split(g.k) }));

  // Why calls were cut early.
  const cut = people.filter(p => p.bucket === "silent");
  const cutCount = (k: string) => cut.filter(p => p.cut?.kind === k).length;
  const lines = new Map<string, { line: string; n: number }>();
  for (const p of cut.filter(p => p.cut?.kind === "after")) {
    const l = p.cut?.line ?? "(during the call)", key = l.split(/\s+/).slice(0, 5).join(" ");
    const g = lines.get(key) ?? { line: l, n: 0 };
    lines.set(key, { line: l.length > g.line.length ? l : g.line, n: g.n + 1 });
  }
  const topLines = [...lines.values()].sort((a, b) => b.n - a.n).slice(0, 5);

  // Who to follow up: every person in a list that asks for action.
  const actKeys = new Set(buckets.filter((b: Bucket) => b.group === "act").map(b => b.key));
  const followUp: Person[] = people.filter(p => actKeys.has(p.bucket)).sort((a, b) => label(a.bucket).localeCompare(label(b.bucket)) || a.name.localeCompare(b.name));
  const interested = groups[0]!.n;

  const th = "border-b border-slate-300 py-1.5 pr-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500";
  const td = "border-b border-slate-100 py-1.5 pr-3 align-top";
  return (
    <main className="report mx-auto max-w-4xl bg-white p-6 text-slate-900">
      <style>{`@media print { aside, nav, header, .no-print { display: none !important; } body { background: #fff !important; } .report { max-width: none; padding: 0; } section { break-inside: avoid; } table { page-break-inside: auto; } tr { break-inside: avoid; } }`}</style>
      <div className="no-print mb-4 flex flex-wrap items-center gap-3">
        <PrintButton />
        {tenant.rows[0]?.exports_enabled && <a className="text-sm text-brand" href={`/campaigns/${id}/dashboard/export`}>Download the full list (CSV, opens in Excel)</a>}
        <Link className="text-sm text-slate-600" href={`/campaigns/${id}/dashboard`}>Back to the dashboard</Link>
      </div>

      <div className="mb-5 border-b border-slate-200 pb-3">
        <p className="text-xs uppercase tracking-wide text-slate-500">{tenant.rows[0]?.name ?? ""} · Calling campaign report</p>
        <h1 className="text-2xl font-semibold">{c.name}</h1>
        <p className="text-sm text-slate-600">Agent: {c.agent_name} · Calls from {day(s.firstAt)} to {day(s.lastAt)} · Report made {stamp(new Date())}</p>
      </div>

      <section className="mb-6">
        <h2 className="mb-2 text-lg font-semibold">At a glance</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {[
            ["People in the list", s.contacts],
            ["People called", s.called],
            ["Total calls made", s.totalCalls],
            ["Answered by a person", answered.length],
            ["Interested", interested],
            ["Minutes on the phone", s.minutes],
          ].map(([l, n]) => (
            <div key={String(l)} className="rounded-lg border border-slate-200 p-3"><p className="text-2xl font-semibold tabular-nums">{n}</p><p className="text-xs text-slate-600">{l}</p></div>))}
        </div>
        <p className="mt-2 text-sm text-slate-700">{interested} of {answered.length} people who answered are interested ({pct(interested, answered.length)}). {answered.length} of {s.called} people called answered ({pct(answered.length, s.called)}).</p>
      </section>

      <section className="mb-6">
        <h2 className="mb-2 text-lg font-semibold">Calls made</h2>
        <table className="w-full text-sm">
          <thead><tr><th className={th}>Type of call</th><th className={th}>What it is</th><th className={`${th} text-right`}>Calls</th></tr></thead>
          <tbody>
            <tr><td className={td}>First calls</td><td className={td}>One per person</td><td className={`${td} text-right tabular-nums`}>{s.firstCalls}</td></tr>
            <tr><td className={td}>Automatic retries</td><td className={td}>The earlier call was not answered</td><td className={`${td} text-right tabular-nums`}>{s.repeat.retryUnanswered}</td></tr>
            <tr><td className={td}>Call-backs</td><td className={td}>At the time the person asked for</td><td className={`${td} text-right tabular-nums`}>{s.repeat.callback}</td></tr>
            {s.repeat.again > 0 && <tr><td className={td}>Called again by hand</td><td className={td}>Started by your team</td><td className={`${td} text-right tabular-nums`}>{s.repeat.again}</td></tr>}
            <tr><td className={`${td} font-semibold`}>Total</td><td className={td} /><td className={`${td} text-right font-semibold tabular-nums`}>{s.totalCalls}</td></tr>
          </tbody>
        </table>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <table className="w-full text-sm"><tbody>
            <tr><td className={`${td} font-medium`} colSpan={2}>Not answered the first time: {s.retries.due} people</td></tr>
            <tr><td className={td}>Called again</td><td className={`${td} text-right tabular-nums`}>{s.retries.done}</td></tr>
            <tr><td className={td}>Waiting to be called again</td><td className={`${td} text-right tabular-nums`}>{s.retries.waiting}</td></tr>
            <tr><td className={td}>Not called again (voicemail, failed call, or try limit)</td><td className={`${td} text-right tabular-nums`}>{s.retries.stopped}</td></tr>
          </tbody></table>
          <table className="w-full text-sm"><tbody>
            <tr><td className={`${td} font-medium`} colSpan={2}>Asked to be called back: {s.callbacks.asked} people</td></tr>
            <tr><td className={td}>Called back</td><td className={`${td} text-right tabular-nums`}>{s.callbacks.done}</td></tr>
            <tr><td className={td}>Booked, still to call</td><td className={`${td} text-right tabular-nums`}>{s.callbacks.booked}</td></tr>
            <tr><td className={td}>Not booked (call them yourself)</td><td className={`${td} text-right tabular-nums`}>{s.callbacks.notBooked}</td></tr>
          </tbody></table>
        </div>
      </section>

      {s.callbackLog.length > 0 && <section className="mb-6"><CallbackLog rows={s.callbackLog} open /></section>}

      <section className="mb-6">
        <h2 className="mb-2 text-lg font-semibold">What the {answered.length} people who answered said</h2>
        <table className="w-full text-sm">
          <thead><tr><th className={th}>Result</th><th className={th}>Made up of</th><th className={`${th} text-right`}>People</th><th className={`${th} text-right`}>Share</th></tr></thead>
          <tbody>
            {groups.map(g => (
              <tr key={g.k}><td className={`${td} font-medium`}>{g.title}</td><td className={`${td} text-slate-600`}>{g.parts.map(([k, n]) => `${label(k)} ${n}`).join(", ") || "-"}</td>
                <td className={`${td} text-right tabular-nums`}>{g.n}</td><td className={`${td} text-right tabular-nums`}>{pct(g.n, answered.length)}</td></tr>))}
          </tbody>
        </table>
      </section>

      {cut.length > 0 && <section className="mb-6">
        <h2 className="mb-2 text-lg font-semibold">Why {cut.length} calls were cut early</h2>
        <table className="w-full text-sm"><tbody>
          <tr><td className={td}>Said nothing, hung up during the greeting</td><td className={`${td} text-right tabular-nums`}>{cutCount("greeting")}</td></tr>
          <tr><td className={td}>Stayed on, but the agent heard nothing</td><td className={`${td} text-right tabular-nums`}>{cutCount("unheard")}</td></tr>
          <tr><td className={td}>Talked, then hung up after one of the agent&apos;s lines</td><td className={`${td} text-right tabular-nums`}>{cutCount("after")}</td></tr>
        </tbody></table>
        {topLines.length > 0 && <>
          <p className="mt-2 text-sm font-medium">The lines they hung up after most</p>
          <ol className="list-decimal pl-5 text-sm text-slate-700">{topLines.map(t => <li key={t.line}>&ldquo;{t.line.length > 160 ? `${t.line.slice(0, 160)}…` : t.line}&rdquo; ({t.n})</li>)}</ol>
        </>}
      </section>}

      <section className="mb-6">
        <h2 className="mb-2 text-lg font-semibold">Everyone by list</h2>
        <table className="w-full text-sm">
          <thead><tr><th className={th}>List</th><th className={`${th} text-right`}>People</th></tr></thead>
          <tbody>{buckets.filter(b => people.some(p => p.bucket === b.key)).map(b => (
            <tr key={b.key}><td className={td}>{b.label}</td><td className={`${td} text-right tabular-nums`}>{people.filter(p => p.bucket === b.key).length}</td></tr>))}</tbody>
        </table>
      </section>

      <section className="mb-6">
        <h2 className="mb-2 text-lg font-semibold">To follow up: {followUp.length} people</h2>
        {followUp.length ? <table className="w-full text-sm">
          <thead><tr><th className={th}>Name</th><th className={th}>Phone</th><th className={th}>List</th><th className={th}>Details</th></tr></thead>
          <tbody>{followUp.map(p => (
            <tr key={p.ccId}><td className={td}>{p.name}</td><td className={`${td} whitespace-nowrap`}>{p.phone}</td><td className={td}>{label(p.bucket)}</td>
              <td className={`${td} text-slate-600`}>{[p.answers.filter(a => a.value && a.value !== "No").map(a => `${a.label}: ${a.value}`).join("; "), p.callbackTime ? `Call back: ${p.callbackTime}` : ""].filter(Boolean).join(" · ") || "-"}</td></tr>))}
          </tbody>
        </table> : <p className="text-sm text-slate-600">Nobody is waiting for a follow-up.</p>}
      </section>

      <p className="text-xs text-slate-500">Numbers count each person once, in the list their latest clear answer puts them in. &ldquo;Answered&rdquo; means a person picked up at least once; voicemails and missed calls are not counted as answered.</p>
    </main>
  );
}
