import { Fragment } from "react";
import Link from "next/link";
import { Empty, btn, btnGhost, input } from "@/lib/campaigns/ui";
import { GROUPS, filterQuery, type Bucket, type Facet, type GroupKey, type PeopleFilter, type Person } from "@/lib/dashboards/buckets";
import { followUpAction } from "./actions";

const PAGE = 25;
// Side by side on a wide screen, two to a row on a phone.
const select = "min-w-0 max-w-full flex-1 basis-[45%] rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand sm:flex-none sm:basis-auto";
const TONE: Record<GroupKey, { dot: string; pill: string; ring: string }> = {
  act: { dot: "bg-green-500", pill: "bg-green-50 text-green-800 ring-green-200", ring: "border-green-300" },
  no: { dot: "bg-red-400", pill: "bg-red-50 text-red-800 ring-red-200", ring: "border-red-200" },
  open: { dot: "bg-amber-400", pill: "bg-amber-50 text-amber-800 ring-amber-200", ring: "border-amber-200" },
};
const when = (d: Date) => new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Three big choices, then the finer results inside the chosen one. Empty results are left out. */
export function BucketBoard({ base, filter, buckets }: { base: string; filter: PeopleFilter; buckets: Bucket[] }) {
  const href = (bucket: string | undefined) => `${base}${filterQuery(filter, { bucket })}#people`;
  const total = buckets.reduce((n, b) => n + b.count, 0);
  const open = filter.bucket?.startsWith("group:") ? filter.bucket.slice(6) : buckets.find(b => b.key === filter.bucket)?.group;
  const inside = buckets.filter(b => b.group === open && (b.count > 0 || b.key === filter.bucket));
  const chip = (on: boolean) => `inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm ${on ? "border-brand bg-brand text-white" : "border-slate-300 bg-white text-slate-700 hover:border-brand"}`;
  return (
    <div className="mb-5">
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        {GROUPS.map(g => {
          const sum = buckets.filter(b => b.group === g.key).reduce((n, b) => n + b.count, 0), on = open === g.key;
          return (
            <Link key={g.key} href={href(filter.bucket === `group:${g.key}` ? undefined : `group:${g.key}`)} aria-current={on ? "true" : undefined}
              className={`min-w-0 rounded-2xl border-2 bg-white p-3 shadow-soft transition-colors hover:border-brand sm:p-4 ${on ? "border-brand" : "border-transparent"}`}>
              <span className="flex items-center gap-2 text-xs font-semibold text-slate-700 sm:text-sm"><span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${TONE[g.key].dot}`} />{g.title}</span>
              <span className="mt-1 block text-3xl font-semibold tabular-nums sm:text-4xl">{sum}</span>
              <span className="block text-xs text-slate-500">{total ? Math.round((sum / total) * 100) : 0}% of people</span>
            </Link>);
        })}
      </div>
      {inside.length > 0 && (
        <nav aria-label="Results in this group" className="mt-3 flex flex-wrap gap-2">
          <Link href={href(`group:${open}`)} className={chip(filter.bucket === `group:${open}`)}>All</Link>
          {inside.map(b => <Link key={b.key} href={href(b.key)} title={b.hint} className={chip(filter.bucket === b.key)}>{b.label}<span className="tabular-nums opacity-70">{b.count}</span></Link>)}
        </nav>)}
    </div>
  );
}

/** How each branch (or the first sheet column) is doing. */
export function Breakdown({ base, filter, facet, buckets, people }: { base: string; filter: PeopleFilter; facet: Facet; buckets: Bucket[]; people: Person[] }) {
  const group = new Map(buckets.map(b => [b.key, b.group]));
  const rows = facet.options.map(value => {
    const mine = people.filter(p => p.details[facet.key] === value);
    return { value, total: mine.length, by: GROUPS.map(g => mine.filter(p => group.get(p.bucket) === g.key).length) };
  });
  return (
    <details className="mb-3">
      <summary className="cursor-pointer text-sm font-semibold text-slate-700">Results by {facet.label.toLowerCase()}</summary>
      <div className="mt-2 overflow-x-auto rounded-2xl border border-slate-200/80 bg-white p-4 shadow-soft">
      <table className="w-full min-w-[26rem] text-sm">
        <thead className="text-left text-xs text-slate-500">
          <tr><th className="py-1 font-medium">{facet.label}</th><th className="py-1 text-right font-medium">Total</th>{GROUPS.map(g => <th key={g.key} className="py-1 text-right font-medium">{g.title}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.value} className="border-t border-slate-100">
              <td className="py-1.5"><Link className="text-brand" href={`${base}${filterQuery(filter, { [`f_${facet.key}`]: r.value })}#people`}>{r.value}</Link></td>
              <td className="py-1.5 text-right tabular-nums">{r.total}</td>
              {r.by.map((n, i) => <td key={GROUPS[i]!.key} className="py-1.5 text-right tabular-nums">{n}</td>)}
            </tr>))}
        </tbody>
      </table>
      </div>
    </details>
  );
}

export function PeopleList({ base, filter, buckets, facets, people, page, canWrite, canExport }: {
  base: string; filter: PeopleFilter; buckets: Bucket[]; facets: Facet[]; people: Person[]; page: number; canWrite: boolean; canExport: boolean;
}) {
  const bucket = new Map(buckets.map(b => [b.key, b]));
  const picked = filter.bucket?.startsWith("group:") ? GROUPS.find(g => `group:${g.key}` === filter.bucket)?.title : bucket.get(filter.bucket ?? "")?.label;
  const pages = Math.max(1, Math.ceil(people.length / PAGE)), at = Math.min(Math.max(page, 1), pages);
  const self = `${base}${filterQuery(filter, { page: at > 1 ? String(at) : undefined })}`;
  const filtered = !!(filter.bucket || filter.q || filter.follow || Object.keys(filter.details).length);
  return (
    <section id="people" aria-label="People" className="mb-4 scroll-mt-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{picked ?? "Everyone"} <span className="font-normal text-slate-500">({people.length})</span></h2>
        {canExport && people.length > 0 && <a className={btnGhost} href={`${base}/export${filterQuery(filter)}`}>Download this list</a>}
      </div>
      <form key={filterQuery(filter)} action={base} className="mb-3">
        {filter.bucket && <input type="hidden" name="bucket" value={filter.bucket} />}
        <div className="flex gap-2">
          <input className={`${input} min-w-0 sm:!w-80`} type="search" name="q" defaultValue={filter.q ?? ""} placeholder="Search name, number or words said" aria-label="Search" />
          <button className={btn}>Search</button>
        </div>
        <details className="mt-2" open={!!(filter.follow || Object.keys(filter.details).length)}>
          <summary className="cursor-pointer text-sm text-brand">More filters</summary>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {facets.map(f => (
              <select key={f.key} className={select} name={`f_${f.key}`} defaultValue={filter.details[f.key] ?? ""} aria-label={f.label}>
                <option value="">{f.label}: all</option>
                {f.options.map(o => <option key={o} value={o}>{f.label} {o}</option>)}
              </select>))}
            <select className={select} name="follow" defaultValue={filter.follow ?? ""} aria-label="Follow-up">
              <option value="">Follow-up: all</option><option value="open">Not followed up</option><option value="done">Followed up</option>
            </select>
            <button className={btnGhost}>Apply</button>
          </div>
        </details>
        {filtered && <Link className="mt-2 inline-block text-sm text-brand" href={`${base}#people`}>Show everyone</Link>}
      </form>

      {people.length === 0 ? <Empty title="No one matches these filters">{filtered && <Link className="text-brand" href={`${base}#people`}>Clear filters</Link>}</Empty> : (
        <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200/80 bg-white shadow-soft">
          {people.slice((at - 1) * PAGE, at * PAGE).map(p => {
            const b = bucket.get(p.bucket);
            return (
              <li key={p.contactId} className="grid gap-x-4 gap-y-2 p-4 md:grid-cols-[15rem_1fr_auto] md:items-start">
                <div className="min-w-0">
                  <p className="break-words font-medium">{p.name}</p>
                  <a className="text-sm text-brand tabular-nums" href={`tel:${p.phone}`}>{p.phone}</a>
                </div>
                <div className="min-w-0 text-sm">
                  <p className="flex flex-wrap items-center gap-2">
                    {b && <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${TONE[b.group].pill}`}>{b.label}</span>}
                    {p.onDncList && p.bucket !== "dnc" && <span className="rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-800 ring-1 ring-inset ring-red-200">On do-not-call list</span>}
                    <span className="text-xs text-slate-500">{p.calls ? `${p.calls} ${p.calls === 1 ? "call" : "calls"}, last ${when(p.lastCallAt!)}` : "No calls yet"}</span>
                  </p>
                  {(p.summary || p.answers.length > 0 || Object.keys(p.details).length > 0) && (
                    <details className="group mt-1">
                      <summary className="cursor-pointer list-none text-slate-700">
                        {p.summary && <span className="line-clamp-1 break-words group-open:line-clamp-none">{p.summary}</span>}
                        <span className="text-xs text-brand group-open:hidden">More details</span>
                        <span className="hidden text-xs text-brand group-open:inline">Hide details</span>
                      </summary>
                      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
                        {[...facets.filter(f => p.details[f.key]).map(f => ({ label: f.label, value: p.details[f.key]! })), ...p.answers].map(a => (
                          <Fragment key={a.label}><dt className="text-slate-500">{a.label}</dt><dd className="break-words text-slate-800">{a.value}</dd></Fragment>))}
                      </dl>
                    </details>)}
                </div>
                <div className="flex items-center gap-3 md:flex-col md:items-end md:gap-2">
                  {p.callId && p.tickable && canWrite && b?.group === "act" && (
                    <form action={followUpAction}>
                      <input type="hidden" name="id" value={p.callId} /><input type="hidden" name="back" value={self} /><input type="hidden" name="actioned" value={String(!p.actioned)} />
                      <button aria-pressed={p.actioned} className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset ${p.actioned ? "bg-green-50 text-green-800 ring-green-200" : "bg-white text-slate-700 ring-slate-300 hover:text-brand hover:ring-brand"}`}>
                        {p.actioned ? "Followed up ✓" : "Mark followed up"}
                      </button>
                    </form>)}
                  {p.callId && <Link className="text-sm text-brand" href={`/results/call/${p.callId}`} aria-label={`Open the call with ${p.name}`}>Open call</Link>}
                </div>
              </li>);
          })}
        </ul>)}

      {pages > 1 && (
        <nav aria-label="Pages" className="mt-3 flex items-center justify-between text-sm">
          {at > 1 ? <Link className={btnGhost} href={`${base}${filterQuery(filter, { page: String(at - 1) })}#people`}>Previous</Link> : <span />}
          <span className="text-slate-600">Page {at} of {pages}</span>
          {at < pages ? <Link className={btnGhost} href={`${base}${filterQuery(filter, { page: String(at + 1) })}#people`}>Next</Link> : <span />}
        </nav>)}
    </section>
  );
}
