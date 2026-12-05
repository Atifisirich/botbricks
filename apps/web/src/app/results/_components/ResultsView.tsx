import Link from "next/link";
import { Empty, Pager, btn, btnGhost, first, input, istDateTime, pageParam } from "@/lib/campaigns/ui";
import { getResults, listAssignees, type ResultFilters, type Scope } from "@/lib/results/queries";
import { formatDuration } from "@/lib/results/pivot";
import { AnswerValue, OutcomePill, statusWords } from "@/components/results/Answer";
import type { Db } from "@/lib/campaigns/common";
import { toggleActionedAction } from "../actions";

const PAGE = 25;

export function filtersFrom(sp: Record<string, string | string[] | undefined>): ResultFilters {
  const a = first(sp.actioned);
  return { outcome: first(sp.outcome) || undefined, status: first(sp.status) || undefined, q: first(sp.q) || undefined, from: first(sp.from) || undefined, to: first(sp.to) || undefined,
    actioned: a === "open" || a === "done" ? a : undefined, assignedTo: first(sp.assignedTo) || undefined, page: pageParam(sp.page), pageSize: PAGE };
}

export default async function ResultsView({ db, tenantId, scope, base, sp, exportsEnabled, branchIds }: {
  db: Db; tenantId: string; scope: Scope; branchIds?: string[]; base: string; sp: Record<string, string | string[] | undefined>; exportsEnabled: boolean;
}) {
  const f = filtersFrom(sp);
  const [{ rows, total, fields, outcomes, stats }, assignees] = await Promise.all([getResults(db, tenantId, scope, f, {}, branchIds), listAssignees(db, tenantId)]);
  const keep = { q: f.q, outcome: f.outcome, status: f.status, from: f.from, to: f.to, actioned: f.actioned, assignedTo: f.assignedTo };
  const qs = new URLSearchParams(Object.entries(keep).filter(([, v]) => v) as [string, string][]);
  const exportQs = new URLSearchParams(qs); exportQs.set(scope.campaignId ? "campaign" : "agent", (scope.campaignId ?? scope.agentId)!);
  const selfUrl = `${base}${qs.size ? `?${qs}` : ""}`;
  const hasFilters = qs.size > 0;

  const more = !!(f.status || f.from || f.to || f.assignedTo);
  const pct = (n: number) => stats.people ? `${Math.round((n / stats.people) * 100)}%` : "–";
  return (
    <>
      <section aria-label="At a glance" className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="People called" value={stats.people.toLocaleString("en-IN")} />
        <Stat label="Picked up" value={stats.answered.toLocaleString("en-IN")} note={`${pct(stats.answered)} of people called`} />
        <Link href={`${base}?actioned=open&status=completed`} className="rounded-2xl border border-amber-200 bg-amber-50 p-4 transition hover:border-amber-300">
          <div className="text-sm font-medium text-amber-800">Need follow-up</div>
          <div className="mt-1 font-display text-3xl font-bold text-amber-900">{stats.needsFollowUp.toLocaleString("en-IN")}</div>
          <div className="mt-0.5 text-xs text-amber-700">Answered calls not yet followed up</div></Link>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="text-sm font-medium text-slate-500">Top results</div>
          {stats.outcomes.length === 0 ? <div className="mt-2 text-sm text-slate-400">None yet</div> : (
            <ul className="mt-2 space-y-1.5">{stats.outcomes.map(o => (
              <li key={o.outcome}><Link href={`${base}?outcome=${encodeURIComponent(o.outcome)}`} className="flex items-center justify-between gap-2 text-sm hover:text-brand">
                <span className="truncate">{o.outcome}</span><span className="font-semibold tabular-nums">{o.count}</span></Link></li>))}</ul>)}
        </div>
      </section>

      <form action={base} className="mb-4 rounded-2xl border border-slate-200 bg-white p-3" aria-label="Filters">
        <div className="flex flex-wrap gap-2">
          <input className={`${input} min-w-[12rem] flex-1`} name="q" defaultValue={f.q} placeholder="Search name, phone or summary" aria-label="Search" />
          <select className={`${input} w-auto`} name="outcome" defaultValue={f.outcome ?? ""} aria-label="Result"><option value="">All results</option>{outcomes.map(o => <option key={o} value={o}>{o}</option>)}</select>
          <select className={`${input} w-auto`} name="actioned" defaultValue={f.actioned ?? ""} aria-label="Follow-up"><option value="">Any follow-up</option><option value="open">Needs follow-up</option><option value="done">Followed up</option></select>
          <button className={btn}>Show</button>{hasFilters && <Link className={btnGhost} href={base}>Clear</Link>}
        </div>
        <details className="mt-2" open={more}>
          <summary className="cursor-pointer text-sm font-medium text-slate-500 hover:text-brand">More filters</summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <select className={input} name="status" defaultValue={f.status ?? ""} aria-label="Call status"><option value="">Answered or not</option>{["completed", "no_answer", "busy", "voicemail", "failed", "in_progress", "queued"].map(s => <option key={s} value={s}>{statusWords(s)}</option>)}</select>
            <label className="text-xs text-slate-500">From<input className={input} type="date" name="from" defaultValue={f.from} /></label>
            <label className="text-xs text-slate-500">To<input className={input} type="date" name="to" defaultValue={f.to} /></label>
            <select className={`${input} self-end`} name="assignedTo" defaultValue={f.assignedTo ?? ""} aria-label="Assigned to"><option value="">Assigned to anyone</option>{assignees.map(a => <option key={a.userId} value={a.userId}>{a.name}</option>)}</select>
          </div>
        </details>
      </form>

      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="text-slate-600"><strong className="text-slate-900">{total.toLocaleString("en-IN")}</strong> {total === 1 ? "person" : "people"}{hasFilters ? " match" : ""}. Click a row to see the full call.</span>
        {exportsEnabled
          ? <span className="flex gap-2"><a className={btnGhost} href={`/results/export?${exportQs}&format=xlsx`}>Download Excel</a><a className={btnGhost} href={`/results/export?${exportQs}&format=csv`}>CSV</a></span>
          : <span className="text-xs text-slate-500">Downloads are turned off for your account.</span>}
      </div>

      {rows.length === 0 ? <Empty title={hasFilters ? "Nobody matches these filters" : "No calls yet"}>{hasFilters ? "Try clearing a filter." : "Results appear here as soon as calls finish."}</Empty> : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600"><tr>
              <th className="px-4 py-3">Person</th>
              <th className="px-4 py-3">Result</th>
              {fields.map(fd => <th key={fd.key} className="px-4 py-3 whitespace-nowrap">{fd.label}</th>)}
              <th className="px-4 py-3">When</th><th className="px-4 py-3">Follow-up</th><th className="w-8 px-2 py-3"><span className="sr-only">Open</span></th></tr></thead>
            <tbody>{rows.map(r => (
              <tr key={r.conversationId} className="group relative border-t border-slate-100 align-middle transition-colors hover:bg-brand-50/50">
                <td className="px-4 py-3">
                  <Link href={`/results/call/${r.conversationId}`} className="font-semibold text-slate-900 after:absolute after:inset-0 after:content-[''] group-hover:text-brand">{r.contactName ?? "Inbound caller"}</Link>
                  <div className="text-xs text-slate-500">{r.contactPhone ?? ""}</div></td>
                <td className="px-4 py-3"><OutcomePill outcome={r.outcome} status={r.status} sentiment={r.sentiment} /></td>
                {fields.map(fd => <td key={fd.key} className="px-4 py-3"><AnswerValue type={fd.type} value={r.values?.[fd.key]} /></td>)}
                <td className="px-4 py-3 whitespace-nowrap text-xs text-slate-500">{istDateTime(r.startedAt).replace(" IST", "")}{r.status === "completed" && r.durationSec ? <div>{formatDuration(r.durationSec)}{r.attempts > 1 ? `, try ${r.attempts}` : ""}</div> : null}</td>
                <td className="relative z-10 px-4 py-3 whitespace-nowrap">
                  <form action={toggleActionedAction}><input type="hidden" name="id" value={r.conversationId} /><input type="hidden" name="back" value={selfUrl} /><input type="hidden" name="actioned" value={String(!r.actioned)} />
                    <button className={`rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${r.actioned ? "bg-green-50 text-green-800 ring-green-200" : "bg-white text-slate-700 ring-slate-300 hover:ring-brand hover:text-brand"}`} title={r.actioned ? "Mark as still needing follow-up" : "Mark as followed up"}>{r.actioned ? "Done" : "To do"}</button></form>
                  {r.assignedName && <div className="mt-1 text-xs text-slate-500">{r.assignedName}</div>}
                </td>
                <td className="px-2 py-3 text-slate-300 group-hover:text-brand"><svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 4l4 4-4 4" /></svg></td>
              </tr>))}</tbody>
          </table>
        </div>)}
      <Pager base={base} page={f.page ?? 1} pageSize={PAGE} total={total} params={keep} />
    </>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className="text-sm font-medium text-slate-500">{label}</div>
      <div className="mt-1 font-display text-3xl font-bold text-slate-900">{value}</div>
      {note && <div className="mt-0.5 text-xs text-slate-500">{note}</div>}
    </div>
  );
}
