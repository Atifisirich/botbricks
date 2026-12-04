import Link from "next/link";
import { Empty, Pager, StatusBadge, btn, btnGhost, first, input, istDateTime, pageParam } from "@/lib/campaigns/ui";
import { getResults, listAssignees, type ResultFilters, type Scope } from "@/lib/results/queries";
import { fieldCells, formatDuration, sentimentLabel } from "@/lib/results/pivot";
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
  const [{ rows, total, fields, outcomes }, assignees] = await Promise.all([getResults(db, tenantId, scope, f, {}, branchIds), listAssignees(db, tenantId)]);
  const keep = { q: f.q, outcome: f.outcome, status: f.status, from: f.from, to: f.to, actioned: f.actioned, assignedTo: f.assignedTo };
  const qs = new URLSearchParams(Object.entries(keep).filter(([, v]) => v) as [string, string][]);
  const exportQs = new URLSearchParams(qs); exportQs.set(scope.campaignId ? "campaign" : "agent", (scope.campaignId ?? scope.agentId)!);
  const selfUrl = `${base}${qs.size ? `?${qs}` : ""}`;
  const hasFilters = qs.size > 0;

  return (
    <>
      <form action={base} className="mb-4 grid gap-2 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Filters">
        <input className={input} name="q" defaultValue={f.q} placeholder="Search name, phone or summary" aria-label="Search" />
        <select className={input} name="outcome" defaultValue={f.outcome ?? ""} aria-label="Outcome"><option value="">Any outcome</option>{outcomes.map(o => <option key={o} value={o}>{o}</option>)}</select>
        <select className={input} name="status" defaultValue={f.status ?? ""} aria-label="Call status"><option value="">Any call status</option>{["completed", "no_answer", "busy", "voicemail", "failed", "in_progress", "queued"].map(s => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}</select>
        <select className={input} name="actioned" defaultValue={f.actioned ?? ""} aria-label="Follow-up"><option value="">Any follow-up state</option><option value="open">Needs action</option><option value="done">Actioned</option></select>
        <label className="text-xs text-slate-500">From<input className={input} type="date" name="from" defaultValue={f.from} /></label>
        <label className="text-xs text-slate-500">To<input className={input} type="date" name="to" defaultValue={f.to} /></label>
        <select className={`${input} self-end`} name="assignedTo" defaultValue={f.assignedTo ?? ""} aria-label="Assigned to"><option value="">Anyone</option>{assignees.map(a => <option key={a.userId} value={a.userId}>{a.name}</option>)}</select>
        <div className="flex items-end gap-2"><button className={btn}>Apply</button>{hasFilters && <Link className={btnGhost} href={base}>Clear</Link>}</div>
      </form>

      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="text-slate-600">{total.toLocaleString("en-IN")} {total === 1 ? "contact" : "contacts"}{hasFilters ? " match your filters" : ""}. Each row shows the latest call to that contact.</span>
        {exportsEnabled
          ? <span className="flex gap-2"><a className={btnGhost} href={`/results/export?${exportQs}&format=csv`}>Export CSV</a><a className={btnGhost} href={`/results/export?${exportQs}&format=xlsx`}>Export Excel</a></span>
          : <span className="text-xs text-slate-500">Exports are turned off for your account.</span>}
      </div>

      {rows.length === 0 ? <Empty title={hasFilters ? "No results match these filters" : "No calls yet"}>{hasFilters ? "Try clearing a filter." : "Results appear here as calls finish."}</Empty> : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600"><tr>
              <th className="p-3">Contact</th>
              {fields.map(fd => <th key={fd.key} className="p-3 whitespace-nowrap">{fd.label}</th>)}
              <th className="p-3">Outcome</th><th className="p-3">Attempts</th><th className="p-3">Duration</th><th className="p-3">Sentiment</th><th className="p-3">Follow-up</th></tr></thead>
            <tbody>{rows.map(r => {
              const cells = fieldCells(r, fields);
              return (
                <tr key={r.conversationId} className="border-t border-slate-100 align-top">
                  <td className="p-3"><Link className="font-medium text-brand" href={`/results/call/${r.conversationId}`}>{r.contactName ?? "Inbound caller"}</Link><div className="text-xs text-slate-500">{r.contactPhone ?? "—"}</div><div className="text-xs text-slate-400">{istDateTime(r.startedAt)}</div></td>
                  {cells.map((c, i) => <td key={fields[i]!.key} className="p-3">{c || <span className="text-slate-300">—</span>}</td>)}
                  <td className="p-3">{r.outcome ?? <StatusBadge status={r.status} />}</td>
                  <td className="p-3">{r.attempts}</td><td className="p-3 whitespace-nowrap">{formatDuration(r.durationSec)}</td>
                  <td className="p-3">{sentimentLabel(r.sentiment)}</td>
                  <td className="p-3 whitespace-nowrap">
                    <form action={toggleActionedAction}><input type="hidden" name="id" value={r.conversationId} /><input type="hidden" name="back" value={selfUrl} /><input type="hidden" name="actioned" value={String(!r.actioned)} />
                      <button className={r.actioned ? "text-green-700 hover:underline" : "text-brand hover:underline"}>{r.actioned ? "✓ Actioned" : "Mark actioned"}</button></form>
                    {r.assignedName && <div className="text-xs text-slate-500">→ {r.assignedName}</div>}
                    {r.notes && <div className="max-w-[12rem] truncate text-xs text-slate-500" title={r.notes}>{r.notes}</div>}
                  </td>
                </tr>);
            })}</tbody>
          </table>
        </div>)}
      <Pager base={base} page={f.page ?? 1} pageSize={PAGE} total={total} params={keep} />
    </>
  );
}
