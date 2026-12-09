import { Fragment } from "react";
import Link from "next/link";
import { Empty, btn, btnGhost, input } from "@/lib/campaigns/ui";
import type { Chart } from "@/lib/agents/constants";
import { GROUPS, MAX_CALLS, RECALL_KEYS, canRecall, filterQuery, overdueDays, tokens, toDo, type Bucket, type Facet, type GroupKey, type PeopleFilter, type Person } from "@/lib/dashboards/buckets";
import { callAgainAction, correctResultAction, followUpAction, markAction } from "./actions";
import type { Board } from "@/lib/dashboards/board";

const PAGE = 25;
// Side by side on a wide screen, two to a row on a phone.
const select = "min-w-0 max-w-full flex-1 basis-[45%] rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand sm:flex-none sm:basis-auto";
const TONE: Record<GroupKey, { dot: string; pill: string; ring: string }> = {
  act: { dot: "bg-green-500", pill: "bg-green-50 text-green-800 ring-green-200", ring: "border-green-300" },
  no: { dot: "bg-red-400", pill: "bg-red-50 text-red-800 ring-red-200", ring: "border-red-200" },
  open: { dot: "bg-amber-400", pill: "bg-amber-50 text-amber-800 ring-amber-200", ring: "border-amber-200" },
};
const when = (d: Date) => new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** What to do now, one tile for each kind of follow-up. Everything finished or unanswered sits in the line below. */
export function BucketBoard({ base, filter, buckets, people }: { base: string; filter: PeopleFilter; buckets: Bucket[]; people: Person[] }) {
  const href = (bucket: string | undefined) => `${base}${filterQuery(filter, { bucket })}#people`;
  const waiting = toDo(people, buckets);
  const tiles = buckets.filter(b => b.group === "act")
    .map(b => ({ ...b, left: waiting.filter(p => p.bucket === b.key) }))
    .filter(b => b.left.length > 0 || b.key === filter.bucket);
  const sum = (group: GroupKey) => buckets.filter(b => b.group === group).reduce((n, b) => n + b.count, 0);
  const tabs: [string | undefined, string, number][] = [
    [undefined, "To do", waiting.length], ["done", "Done", sum("act") - waiting.length], ["group:no", "Closed", sum("no")],
    ["group:open", "Still no answer", sum("open")], ["all", "Everyone", people.length],
  ];
  const open = filter.bucket?.startsWith("group:") ? filter.bucket.slice(6) : buckets.find(b => b.key === filter.bucket && b.group !== "act")?.group;
  const inside = buckets.filter(b => b.group === open && b.count > 0);
  // The three lists that can be called again come first, in the order of how far the call got.
  const place = (key: string) => { const at = RECALL_KEYS.indexOf(key); return at < 0 ? RECALL_KEYS.length : at; };
  const unanswered = buckets.filter(b => b.group === "open" && (b.count > 0 || (RECALL_KEYS.includes(b.key) && people.some(p => p.calls > 0)))).sort((a, b) => place(a.key) - place(b.key));
  const chip = (on: boolean) => `inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm ${on ? "border-brand bg-brand text-white" : "border-slate-300 bg-white text-slate-700 hover:border-brand"}`;
  return (
    <div className="mb-4">
      {tiles.length > 0 && (
        <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
          {tiles.map(b => {
            const on = filter.bucket === b.key, timed = b.left.filter(p => p.callbackTime).length;
            return (
              <Link key={b.key} href={href(on ? undefined : b.key)} aria-current={on ? "true" : undefined} title={b.hint}
                className={`min-w-0 rounded-xl border-2 bg-white px-3 py-2 shadow-soft transition-colors hover:border-brand ${on ? "border-brand" : "border-transparent"}`}>
                <span className="block text-2xl font-semibold tabular-nums">{b.left.length}</span>
                <span className="block text-sm font-medium leading-snug text-slate-700">{b.label}</span>
                {/call.?back/i.test(b.label) && timed > 0 && <span className="block text-xs text-slate-500">{timed} gave a time</span>}
              </Link>);
          })}
        </div>)}
      {unanswered.length > 0 && (
        <section aria-label="Still no answer" className="mb-3">
          <h2 className="mb-1 text-sm font-semibold text-slate-700">Still no answer</h2>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
            {unanswered.map(b => {
              const callable = people.filter(p => p.bucket === b.key && canRecall(p)).length;
              return (
                <Link key={b.key} href={href(b.key)} aria-current={filter.bucket === b.key ? "true" : undefined} title={b.hint}
                  className={`min-w-0 rounded-xl border-2 bg-white px-3 py-2 shadow-soft transition-colors hover:border-brand ${filter.bucket === b.key ? "border-brand" : "border-transparent"}`}>
                  <span className="block text-2xl font-semibold tabular-nums">{b.count}</span>
                  <span className="block text-sm font-medium leading-snug text-slate-700">{b.label}</span>
                  {callable > 0 && <span className="block text-xs font-semibold text-brand">Call again</span>}
                </Link>);
            })}
          </div>
        </section>)}
      <nav aria-label="Lists" className="flex flex-wrap gap-2">
        {tabs.map(([key, label, n]) => <Link key={label} href={href(key)} className={chip(filter.bucket === key || (!!key?.startsWith("group:") && open === key.slice(6)))}>{label}<span className="tabular-nums opacity-70">{n}</span></Link>)}
      </nav>
      {inside.length > 1 && (
        <nav aria-label="Results in this list" className="mt-2 flex flex-wrap gap-2 border-l-2 border-slate-200 pl-3">
          {inside.map(b => <Link key={b.key} href={href(b.key)} title={b.hint} className={chip(filter.bucket === b.key)}>{b.label}<span className="tabular-nums opacity-70">{b.count}</span></Link>)}
        </nav>)}
    </div>
  );
}

/** What people told us, one card per chart. Pressing a line lists those people; pressing it again clears it. */
export function AnswerCharts({ base, filter, charts, people }: { base: string; filter: PeopleFilter; charts: Chart[]; people: Person[] }) {
  if (!charts.length) return null;
  const filled = charts.map(c => {
    const counts = new Map<string, number>();
    for (const p of people) for (const v of c.from === "sheet" ? tokens(p.details[c.key] ?? "") : p.values[c.key] ? [p.values[c.key]!] : []) counts.set(v, (counts.get(v) ?? 0) + 1);
    const numbers = [...counts.keys()].every(v => /^\d+(\.\d+)?$/.test(v));
    const rows = [...counts].sort((a, b) => numbers ? Number(b[0]) - Number(a[0]) : b[1] - a[1]);
    const total = rows.reduce((n, [, k]) => n + k, 0);
    const average = numbers && c.from === "answer" && total ? rows.reduce((n, [v, k]) => n + Number(v) * k, 0) / total : null;
    return { ...c, rows, total, average };
  }).filter(c => c.total > 0);
  return (
    <section aria-label="What people told us" className="mb-4">
      <h2 className="mb-2 text-lg font-semibold">What people told us</h2>
      {filled.length === 0 ? <p className="text-sm text-slate-600">These fill in as calls finish: {charts.map(c => c.label).join(", ")}.</p> : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filled.map(c => {
            const param = `${c.from === "answer" ? "a" : "f"}_${c.key}`, chosen = c.from === "answer" ? filter.answers?.[c.key] : filter.details[c.key];
            // filterQuery keeps what is already chosen, so clearing a choice means leaving it out of the filter first.
            const without = { ...filter, details: { ...filter.details }, answers: { ...filter.answers } };
            delete (c.from === "answer" ? without.answers : without.details)[c.key];
            return (
              <div key={c.key} className="min-w-0 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-soft">
                <h3 className="text-sm font-semibold text-slate-700">{c.label}</h3>
                <p className="text-xs text-slate-500">{c.average === null ? `${c.total} ${c.total === 1 ? "answer" : "answers"}` : `Average ${c.average.toFixed(1)} from ${c.total}`}</p>
                <ul className="mt-2 space-y-1">
                  {c.rows.slice(0, 8).map(([value, n]) => (
                    <li key={value}>
                      <Link href={`${base}${filterQuery(without, chosen === value ? {} : { [param]: value })}#people`} aria-current={chosen === value ? "true" : undefined}
                        className={`block rounded-md border px-2 py-1 text-sm hover:border-brand ${chosen === value ? "border-brand" : "border-transparent"}`}>
                        <span className="flex justify-between gap-3"><span className="min-w-0 break-words">{value}</span><span className="tabular-nums">{n}</span></span>
                        <span aria-hidden className="mt-1 block h-1.5 rounded bg-slate-100"><span className="block h-1.5 rounded bg-brand" style={{ width: `${Math.round((n / c.total) * 100)}%` }} /></span>
                      </Link>
                    </li>))}
                </ul>
              </div>);
          })}
        </div>)}
    </section>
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

export function PeopleList({ base, campaignId, board, filter, buckets, facets, outcomes, people, page, canWrite, canExport }: {
  base: string; campaignId: string; board: Board; filter: PeopleFilter; buckets: Bucket[]; facets: Facet[]; outcomes: string[]; people: Person[]; page: number; canWrite: boolean; canExport: boolean;
}) {
  const again = canWrite && !!filter.bucket && RECALL_KEYS.includes(filter.bucket);
  const callable = again ? people.filter(canRecall).length : 0;
  const bucket = new Map(buckets.map(b => [b.key, b]));
  const searching = !!(filter.q || filter.follow || Object.keys(filter.answers ?? {}).length);
  const picked = filter.bucket === "all" ? "Everyone" : filter.bucket === "done" ? "Done"
    : filter.bucket?.startsWith("group:") ? GROUPS.find(g => `group:${g.key}` === filter.bucket)?.title
    : filter.bucket ? bucket.get(filter.bucket)?.label : searching ? "Found" : "To do";
  const pages = Math.max(1, Math.ceil(people.length / PAGE)), at = Math.min(Math.max(page, 1), pages);
  const self = `${base}${filterQuery(filter, { page: at > 1 ? String(at) : undefined })}`;
  const filtered = !!(filter.bucket || searching || Object.keys(filter.details).length);
  const todo = !filter.bucket && !searching;
  return (
    <section id="people" aria-label="People" className="mb-4 scroll-mt-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{picked} <span className="font-normal text-slate-500">({people.length})</span></h2>
        {canExport && people.length > 0 && <a className="text-sm text-brand" href={`${base}/export${filterQuery(filter)}`}>Download this list</a>}
      </div>
      <form key={filterQuery(filter)} action={base} className="mb-3">
        {filter.bucket && <input type="hidden" name="bucket" value={filter.bucket} />}
        {Object.entries(filter.answers ?? {}).map(([k, v]) => <input key={k} type="hidden" name={`a_${k}`} value={v} />)}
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
        {filtered && <Link className="mt-2 inline-block text-sm text-brand" href={`${base}#people`}>Back to my to-do list</Link>}
      </form>

      {again && people.length > 0 && (
        <form id="again" action={callAgainAction} className="mb-3 rounded-2xl border border-brand/40 bg-white p-4 shadow-soft">
          <input type="hidden" name="campaign" value={campaignId} /><input type="hidden" name="back" value={self} /><input type="hidden" name="query" value={filterQuery(filter).slice(1)} />
          <h3 className="font-semibold">Call again</h3>
          <p className="mt-1 text-sm text-slate-600">{callable} of {people.length} can be called. Each person gets at most {MAX_CALLS} calls, between 9 am and 9 pm. Numbers on the do-not-call list are never called. Calls are charged to your wallet.</p>
          {callable > 0 && <label className="mt-3 flex items-start gap-2 text-sm"><input type="checkbox" required className="mt-0.5 h-4 w-4" />Yes, make these calls now.</label>}
          {callable > 0 && <div className="mt-3 flex flex-wrap gap-2">
            <button name="scope" value="all" className={btn}>Call all {callable} now</button>
            <button name="scope" value="ticked" className={btnGhost}>Call only the ticked ones</button>
          </div>}
        </form>)}

      {people.length === 0 ? (
        todo && !filtered ? <Empty title="Nothing to do right now">People who need a follow-up appear here as calls finish.</Empty>
          : <Empty title="No one in this list">{filtered && <Link className="text-brand" href={`${base}#people`}>Back to my to-do list</Link>}</Empty>) : (
        <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200/80 bg-white shadow-soft">
          {people.slice((at - 1) * PAGE, at * PAGE).map(p => {
            const b = bucket.get(p.bucket);
            const callback = !!b && /call.?back/i.test(b.label);
            const late = (x: Person) => overdueDays(x, board);
            const info = [...facets.filter(f => p.details[f.key]).map(f => ({ label: f.label, value: p.details[f.key]! })), ...p.answers];
            return (
              <li key={p.contactId} className="grid gap-x-4 gap-y-2 p-4 md:grid-cols-[1fr_auto] md:items-start">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {again && canRecall(p) && <input type="checkbox" name="cc" value={p.ccId} form="again" aria-label={`Tick ${p.name} to call again`} className="h-4 w-4" />}
                    <Link className="break-words font-medium text-brand hover:underline" href={`${base}/person/${p.ccId}`}>{p.name}</Link>
                    {b && <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${TONE[b.group].pill}`}>{b.label}</span>}
                    {p.calls > 0 && (
                      <span title={`${p.calls} ${p.calls === 1 ? "call" : "calls"} to this number${p.lastCallAt ? `, last ${when(p.lastCallAt)}` : ""}`} aria-label={`${p.calls} ${p.calls === 1 ? "call" : "calls"} made`}
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ring-1 ring-inset ${p.calls >= MAX_CALLS ? "bg-amber-50 text-amber-800 ring-amber-200" : "bg-slate-50 text-slate-600 ring-slate-200"}`}>
                        <svg viewBox="0 0 20 20" className="h-3 w-3" fill="currentColor" aria-hidden="true"><path d="M2 3.5A1.5 1.5 0 0 1 3.5 2h2.1a1 1 0 0 1 .97.76l.7 2.8a1 1 0 0 1-.27.95L5.9 7.7a11 11 0 0 0 6.4 6.4l1.2-1.1a1 1 0 0 1 .95-.27l2.8.7a1 1 0 0 1 .75.97v2.1A1.5 1.5 0 0 1 16.5 18C8.5 18 2 11.5 2 3.5Z" /></svg>
                        {p.calls}
                      </span>)}
                    {callback && <span className="text-sm font-semibold">{p.callbackTime ? `Time asked: ${p.callbackTime}` : "No time given"}</span>}
                    {late(p) > 0 && <span className="rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-800 ring-1 ring-inset ring-red-200">{late(p) === 1 ? "1 day late" : `${late(p)} days late`}</span>}
                    {p.onDncList && p.bucket !== "dnc" && <span className="rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-800 ring-1 ring-inset ring-red-200">On do-not-call list</span>}
                  </p>
                  {board.splits.length > 0 && b?.group === "act" && <p className="mt-1 break-words text-sm text-slate-600">{board.splits.map(s => `${s.label}: ${p.values[s.key] ?? "Not known"}`).join(", ")}</p>}
                  {board.row.length > 0 && (() => { const shown = p.answers.filter(a => a.key && board.row.includes(a.key)); return shown.length ? <p className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-sm text-slate-800">{shown.map(a => <span key={a.key}><span className="text-slate-500">{a.label}:</span> {a.value}</span>)}</p> : null; })()}
                  {p.why && <p className="mt-1 break-words text-sm font-medium text-slate-700">Why here: {p.why}</p>}
                  {p.said ? <p className="mt-1 break-words text-sm text-slate-800">They said: &ldquo;{p.said}&rdquo;</p>
                    : p.summary ? <p className="mt-1 break-words text-sm text-slate-700">{p.summary}</p> : null}
                  <p className="mt-1 text-xs text-slate-500">{p.calls ? `${p.calls} ${p.calls === 1 ? "call" : "calls"}, last ${when(p.lastCallAt!)}` : "No calls yet"}{again && p.calls >= MAX_CALLS ? `. Already called ${MAX_CALLS} times` : ""}</p>
                  {(info.length > 0 || (p.said && p.summary)) && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-xs text-brand">More details</summary>
                      {p.said && p.summary && <p className="mt-1 break-words text-sm text-slate-700">{p.summary}</p>}
                      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
                        {info.map(a => <Fragment key={a.label}><dt className="text-slate-500">{a.label}</dt><dd className="break-words text-slate-800">{a.value}</dd></Fragment>)}
                      </dl>
                    </details>)}
                </div>
                <div className="flex flex-wrap items-center gap-2 md:justify-end">
                  {board.whatsapp && board.yes && p.bucket === `o:${board.yes}` && !p.onDncList && (() => { const d = (p.values[board.whatsapp!] ?? p.phone).replace(/\D/g, "").slice(-10); return d.length === 10 ? <a className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700" href={`https://wa.me/91${d}`} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp ${p.name}`}>WhatsApp</a> : null; })()}
                  {b?.group !== "no" && !p.onDncList && <a className="rounded-md bg-brand px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700" href={`tel:${p.phone}`} aria-label={`Call ${p.name} on ${p.phone}`}>Call</a>}
                  {p.callId && p.tickable && canWrite && b?.group === "act" && (
                    <form action={followUpAction}>
                      <input type="hidden" name="id" value={p.callId} /><input type="hidden" name="back" value={self} /><input type="hidden" name="actioned" value={String(!p.actioned)} />
                      <button aria-pressed={p.actioned} className={`rounded-md px-3 py-1.5 text-sm font-medium ring-1 ring-inset ${p.actioned ? "bg-green-50 text-green-800 ring-green-200" : "bg-white text-slate-700 ring-slate-300 hover:ring-brand"}`}>
                        {p.actioned ? "Done ✓" : "Mark done"}
                      </button>
                    </form>)}
                  {canWrite && (b?.group === "act" || p.marks.length > 0) && p.bucket !== "dnc" && <Ticks board={board} person={p} back={self} />}
                  <Link className="px-1 text-sm text-brand" href={`${base}/person/${p.ccId}`} aria-label={`All details of ${p.name}`}>All details</Link>
                  {p.callId && canWrite && outcomes.length > 0 && p.bucket !== "silent" && p.bucket !== "unreached" && p.bucket !== "waiting" && p.bucket !== "marked" && (
                    <details className="w-full md:text-right">
                      <summary className="cursor-pointer text-xs text-brand">Wrong result?</summary>
                      <form action={correctResultAction} className="mt-1 flex gap-2 md:justify-end">
                        <input type="hidden" name="id" value={p.callId} /><input type="hidden" name="back" value={self} />
                        <select name="outcome" required defaultValue="" className="min-w-0 rounded-md border border-slate-300 bg-white px-2 py-1 text-sm" aria-label={`Correct result for ${p.name}`}>
                          <option value="" disabled>Choose the right one</option>
                          {outcomes.filter(o => `o:${o}` !== p.bucket).map(o => <option key={o} value={o}>{board.labels[o] ?? o}</option>)}
                        </select>
                        <button className={btnGhost}>Save</button>
                      </form>
                    </details>)}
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

/** The staff ticks, e.g. "Link sent". Pressing a ticked one takes it off. */
export function Ticks({ board, person, back }: { board: Board; person: Person; back: string }) {
  return (
    <>
      {board.marks.map(mark => {
        const on = person.marks.includes(mark);
        return (
          <form key={mark} action={markAction}>
            <input type="hidden" name="cc" value={person.ccId} /><input type="hidden" name="mark" value={mark} /><input type="hidden" name="on" value={String(!on)} /><input type="hidden" name="back" value={back} />
            <button aria-pressed={on} className={`rounded-md px-3 py-1.5 text-sm font-medium ring-1 ring-inset ${on ? "bg-green-50 text-green-800 ring-green-200" : "bg-white text-slate-700 ring-slate-300 hover:ring-brand"}`}>{mark}{on ? " ✓" : ""}</button>
          </form>);
      })}
    </>
  );
}
