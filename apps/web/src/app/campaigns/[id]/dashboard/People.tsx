import { Fragment } from "react";
import Link from "next/link";
import { Empty, btn, btnGhost, input } from "@/lib/campaigns/ui";
import type { Chart } from "@/lib/agents/constants";
import { GROUPS, MAX_CALLS, RECALL_KEYS, canRecall, filterQuery, overdueDays, tokens, toDo, type Bucket, type Facet, type GroupKey, type PeopleFilter, type Person } from "@/lib/dashboards/buckets";
import { callAgainAction, correctResultAction, followUpAction, markAction } from "./actions";
import type { Board } from "@/lib/dashboards/board";
import type { ResultRule } from "@botbricks/channels";
import { listNote } from "./Summary";
import { UNCLEAR as UNCLEAR_LABEL } from "@botbricks/channels";
import { familyOf } from "@botbricks/core";

const PAGE = 25;
// Side by side on a wide screen, two to a row on a phone.
const select = "min-w-0 max-w-full flex-1 basis-[45%] rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand sm:flex-none sm:basis-auto";
const TONE: Record<GroupKey, { dot: string; pill: string; ring: string }> = {
  act: { dot: "bg-green-500", pill: "bg-green-50 text-green-800 ring-green-200", ring: "border-green-300" },
  no: { dot: "bg-red-400", pill: "bg-red-50 text-red-800 ring-red-200", ring: "border-red-200" },
  open: { dot: "bg-amber-400", pill: "bg-amber-50 text-amber-800 ring-amber-200", ring: "border-amber-200" },
};
const when = (d: Date) => new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/**
 * Where the people who were called ended up: one bar, one coloured piece per list, then each list with its count. Pressing a list
 * shows those people.
 */
export function WhereTheyWent({ base, filter, buckets, people }: { base: string; filter: PeopleFilter; buckets: Bucket[]; people: Person[] }) {
  const called = people.filter(p => p.calls > 0);
  if (!called.length) return null;
  const order: GroupKey[] = ["act", "no", "open"];
  const parts = buckets.map(b => ({ ...b, n: called.filter(p => p.bucket === b.key).length })).filter(b => b.n > 0)
    .sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || b.n - a.n);
  const notYet = people.length - called.length;
  const shade: Record<GroupKey, string> = { act: "bg-green-500", no: "bg-slate-400", open: "bg-amber-400" };
  return (
    <section aria-label="Where everyone went" className="mb-4 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-soft">
      <h2 className="font-semibold">Where the {called.length} people called went</h2>
      <p className="text-xs text-slate-500">{notYet > 0 ? `${notYet} more are not called yet.` : "Everyone has been called at least once."} Green: follow up · Grey: finished · Yellow: no clear answer yet.</p>
      <div className="mt-3 flex h-4 w-full overflow-hidden rounded-full bg-slate-100" aria-hidden>
        {parts.map(b => <span key={b.key} className={`${shade[b.group]} border-r border-white last:border-r-0`} style={{ width: `${(b.n / called.length) * 100}%` }} title={`${b.label}: ${b.n}`} />)}
      </div>
      <ul className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {parts.map(b => (
          <li key={b.key}>
            <Link href={`${base}${filterQuery(filter, { bucket: b.key })}#people`} className="flex items-center justify-between gap-3 rounded-md px-1 py-0.5 hover:bg-slate-50">
              <span className="flex min-w-0 items-center gap-2"><span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${shade[b.group]}`} /><span className="break-words">{b.label}</span></span>
              <span className="tabular-nums text-slate-700">{b.n} <span className="text-xs text-slate-400">({Math.round((b.n / called.length) * 100)}%)</span></span>
            </Link>
          </li>))}
      </ul>
    </section>
  );
}

/**
 * Of the calls a real person answered: how many are interested, how many said no, how many cut the call, and how many talked
 * without a clear answer, each with its lists.
 */
export function AnsweredSplit({ base, filter, buckets, people }: { base: string; filter: PeopleFilter; buckets: Bucket[]; people: Person[] }) {
  const answered = people.filter(p => p.answered);
  if (!answered.length) return null;
  const byKey = new Map(buckets.map(b => [b.key, b]));
  const kind = (key: string): "yes" | "no" | "cut" | "unclear" =>
    key === "silent" ? "cut" : key === `o:${UNCLEAR_LABEL}` ? "unclear" : byKey.get(key)?.group === "act" ? "yes" : byKey.get(key)?.group === "no" || key === "dnc" || key === "marked" ? "no" : "unclear";
  const groups = [
    { k: "yes" as const, title: "Interested", hint: "Want the link, a call back or a person", dot: "bg-green-500" },
    { k: "no" as const, title: "Not interested or not for them", hint: "Said no, no child of that age, already done, wrong number", dot: "bg-slate-400" },
    { k: "cut" as const, title: "Cut the call early", hint: "Picked up, then hung up before answering", dot: "bg-amber-400" },
    { k: "unclear" as const, title: "Talked, no clear answer", hint: "Listen to these calls", dot: "bg-amber-200" },
  ].map(g => {
    const mine = answered.filter(p => kind(p.answered!) === g.k);
    const parts = new Map<string, number>();
    for (const p of mine) parts.set(p.answered!, (parts.get(p.answered!) ?? 0) + 1);
    return { ...g, n: mine.length, parts: [...parts.entries()].sort((a, b) => b[1] - a[1]) };
  });
  const pct = (n: number) => `${Math.round((n / answered.length) * 100)}%`;
  const label = (key: string) => key === "silent" ? "Cut early" : key === "dnc" ? "Do not call" : byKey.get(key)?.label ?? key.replace(/^o:/, "");
  return (
    <section aria-label="What the answered calls came to" className="mb-4 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-soft">
      <h2 className="font-semibold">{answered.length} people answered. Here is what they said</h2>
      <p className="text-xs text-slate-500">Everyone a real person picked up for, at least once. Someone due another call is counted under what their last answered call came to.</p>
      <div className="mt-3 flex h-4 w-full overflow-hidden rounded-full bg-slate-100" aria-hidden>
        {groups.filter(g => g.n).map(g => <span key={g.k} className={`${g.dot} border-r border-white last:border-r-0`} style={{ width: `${(g.n / answered.length) * 100}%` }} title={`${g.title}: ${g.n}`} />)}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {groups.map(g => (
          <div key={g.k} className="rounded-xl border border-slate-100 p-3">
            <p className="flex items-center gap-2 text-sm font-medium"><span aria-hidden className={`h-2.5 w-2.5 rounded-full ${g.dot}`} />{g.title}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{g.n} <span className="text-sm font-normal text-slate-500">({pct(g.n)})</span></p>
            <p className="text-xs text-slate-500">{g.hint}</p>
            {g.parts.length > 0 && <ul className="mt-2 space-y-0.5 text-sm">
              {g.parts.map(([key, n]) => <li key={key}><Link href={`${base}${filterQuery(filter, { bucket: key })}#people`} className="flex justify-between gap-2 hover:underline"><span className="min-w-0 break-words">{label(key)}</span><span className="tabular-nums text-slate-700">{n}</span></Link></li>)}
            </ul>}
          </div>))}
      </div>
    </section>
  );
}

/**
 * Why people cut the call early, from what was said: nothing at all, nothing the agent could hear, or which of the agent's lines
 * they hung up after. The line that loses the most people is the one to change in the script.
 */
export function CutEarlyReasons({ base, filter, people }: { base: string; filter: PeopleFilter; people: Person[] }) {
  const cut = people.filter(p => p.bucket === "silent");
  if (!cut.length) return null;
  const greeting = cut.filter(p => p.cut?.kind === "greeting").length;
  const unheard = cut.filter(p => p.cut?.kind === "unheard").length;
  const after = cut.filter(p => p.cut?.kind === "after");
  // A line cut off as they hung up is still the same line: group by its first words, show the fullest copy.
  const lines = new Map<string, { line: string; n: number }>();
  for (const p of after) {
    const l = p.cut?.line ?? "(during the call)", key = l.split(/\s+/).slice(0, 5).join(" ");
    const g = lines.get(key) ?? { line: l, n: 0 };
    lines.set(key, { line: l.length > g.line.length ? l : g.line, n: g.n + 1 });
  }
  const top = [...lines.values()].sort((a, b) => b.n - a.n).slice(0, 6).map(g => [g.line, g.n] as const);
  const pct = (n: number) => `${Math.round((n / cut.length) * 100)}%`;
  return (
    <section aria-label="Why calls were cut early" className="mb-4 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-soft">
      <h2 className="font-semibold">Why {cut.length} calls were cut early</h2>
      <p className="text-xs text-slate-500">From what was said on each call. Voicemails are in their own list, not here.</p>
      <ul className="mt-3 space-y-1 text-sm">
        <li className="flex justify-between gap-3"><span>Said nothing, hung up during the greeting</span><span className="tabular-nums text-slate-700">{greeting} <span className="text-xs text-slate-400">({pct(greeting)})</span></span></li>
        <li className="flex justify-between gap-3"><span>Stayed on, but the agent heard nothing (listen to these calls)</span><span className="tabular-nums text-slate-700">{unheard} <span className="text-xs text-slate-400">({pct(unheard)})</span></span></li>
        <li className="flex justify-between gap-3"><span>Talked, then hung up after one of the agent&apos;s lines</span><span className="tabular-nums text-slate-700">{after.length} <span className="text-xs text-slate-400">({pct(after.length)})</span></span></li>
      </ul>
      {top.length > 0 && <>
        <h3 className="mt-3 text-sm font-medium">The lines they hung up after</h3>
        <ol className="mt-1 space-y-1 text-sm">
          {top.map(([line, n]) => <li key={line} className="flex justify-between gap-3"><span className="min-w-0 break-words text-slate-700">&ldquo;{line.length > 140 ? `${line.slice(0, 140)}…` : line}&rdquo;</span><span className="shrink-0 tabular-nums text-slate-700">{n}</span></li>)}
        </ol>
      </>}
      <Link href={`${base}${filterQuery(filter, { bucket: "silent" })}#people`} className="mt-3 inline-block text-sm text-brand hover:underline">See everyone who cut early, with the reason for each</Link>
    </section>
  );
}

/**
 * Every list on one board, in three columns: what to do now, what is not finished yet, and what is finished. Each line says how
 * many people are in it and what to do with them; pressing it shows those people below.
 */
export function ListsBoard({ base, filter, buckets, people, board, rules }: { base: string; filter: PeopleFilter; buckets: Bucket[]; people: Person[]; board: Board; rules: Record<string, ResultRule> }) {
  const href = (bucket: string | undefined) => `${base}${filterQuery(filter, { bucket })}#people`;
  const waiting = toDo(people, buckets);
  const done = people.filter(p => p.actioned && buckets.some(b => b.key === p.bucket && b.group === "act")).length;
  const ORDER = ["new", "waiting", "unreached", "voicemail", "silent", ...RECALL_KEYS.slice(2).filter(k => k !== "voicemail")];
  const rank = (k: string) => { const i = ORDER.indexOf(k); return i < 0 ? ORDER.length : i; };
  type Row = { key: string; label: string; n: number; todo: string; strong?: boolean };
  const row = (b: Bucket, n: number): Row => ({ key: b.key, label: b.label, n, todo: listNote(board, rules, b).todo });
  const columns: { title: string; hint: string; tone: GroupKey; rows: Row[] }[] = [
    { title: "Do this now", hint: "They answered. Follow up, then press Mark done.", tone: "act",
      rows: buckets.filter(b => b.group === "act").map(b => ({ ...row(b, waiting.filter(p => p.bucket === b.key).length), strong: true })) },
    { title: "Not finished yet", hint: "No clear answer yet. The campaign calls them again.", tone: "open",
      rows: buckets.filter(b => b.group === "open" && b.count > 0).sort((a, b) => rank(a.key) - rank(b.key)).map(b => row(b, b.count)) },
    { title: "Finished", hint: "Nothing more to do.", tone: "no",
      rows: [...(done ? [{ key: "done", label: "Done (followed up)", n: done, todo: "Already followed up." }] : []), ...buckets.filter(b => b.group === "no" && b.count > 0).map(b => row(b, b.count))] },
  ];
  return (
    <section aria-label="Lists" className="mb-4">
      <div className="grid gap-3 lg:grid-cols-3">
        {columns.map(c => (
          <div key={c.title} className="min-w-0 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-soft">
            <h2 className="flex items-center gap-2 font-semibold"><span aria-hidden className={`h-2.5 w-2.5 rounded-full ${TONE[c.tone].dot}`} />{c.title}</h2>
            <p className="mt-0.5 text-xs text-slate-500">{c.hint}</p>
            {c.rows.length === 0 ? <p className="mt-3 text-sm text-slate-500">Nobody here yet.</p> : (
              <ul className="mt-2 space-y-1">
                {c.rows.map(r => {
                  const on = filter.bucket === r.key;
                  return (
                    <li key={r.key}>
                      <Link href={href(on ? undefined : r.key)} aria-current={on ? "true" : undefined}
                        className={`block rounded-lg border px-3 py-2 transition-colors hover:border-brand ${on ? "border-brand bg-brand/5" : "border-slate-100"}`}>
                        <span className="flex items-baseline justify-between gap-3">
                          <span className="min-w-0 break-words text-sm font-medium text-slate-800">{r.label}</span>
                          <span className={`tabular-nums ${r.strong && r.n > 0 ? "text-xl font-bold text-green-700" : "text-lg font-semibold text-slate-700"}`}>{r.n}</span>
                        </span>
                        <span className="block text-xs text-slate-500">{r.todo}</span>
                      </Link>
                    </li>);
                })}
              </ul>)}
          </div>))}
      </div>
      <p className="mt-2 text-sm"><Link className="text-brand" href={href("all")}>See everyone ({people.length})</Link>{filter.bucket && <> · <Link className="text-brand" href={`${base}#people`}>Back to what to do now</Link></>}</p>
    </section>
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
export function Breakdown({ base, filter, facet, buckets, people, open }: { base: string; filter: PeopleFilter; facet: Facet; buckets: Bucket[]; people: Person[]; open?: boolean }) {
  const group = new Map(buckets.map(b => [b.key, b.group]));
  const rows = facet.options.map(value => {
    const mine = people.filter(p => tokens(p.details[facet.key] ?? "").includes(value));
    return { value, total: mine.length, by: GROUPS.map(g => mine.filter(p => group.get(p.bucket) === g.key).length) };
  });
  return (
    <details className="mb-3" open={open}>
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

export function PeopleList({ base, campaignId, board, filter, buckets, facets, outcomes, people, page, canWrite, canExport, todoNote, agentName }: {
  base: string; campaignId: string; board: Board; filter: PeopleFilter; buckets: Bucket[]; facets: Facet[]; outcomes: string[]; people: Person[]; page: number; canWrite: boolean; canExport: boolean; todoNote?: string; agentName?: string;
}) {
  const again = canWrite && !!filter.bucket && RECALL_KEYS.includes(filter.bucket);
  const callable = again ? people.filter(canRecall).length : 0;
  const bucket = new Map(buckets.map(b => [b.key, b]));
  const searching = !!(filter.q || filter.follow || Object.keys(filter.answers ?? {}).length);
  const picked = filter.bucket === "all" ? "Everyone" : filter.bucket === "done" ? "Done"
    : filter.bucket?.startsWith("group:") ? GROUPS.find(g => `group:${g.key}` === filter.bucket)?.title
    : filter.bucket ? bucket.get(filter.bucket)?.label : searching ? "Found" : "Do this now";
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
      {todoNote && <p className="-mt-1 mb-2 text-sm text-slate-600">What to do: {todoNote}</p>}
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
        {filtered && <Link className="mt-2 inline-block text-sm text-brand" href={`${base}#people`}>Back to what to do now</Link>}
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
                    {callback && (p.nextCallAt
                      ? <span className="rounded-full bg-green-50 px-2.5 py-0.5 text-xs font-semibold text-green-800 ring-1 ring-inset ring-green-200">{agentName ?? "The agent"} calls back {when(p.nextCallAt)}</span>
                      : !p.actioned && <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-inset ring-amber-200">Call them yourself</span>)}
                    {late(p) > 0 && <span className="rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-800 ring-1 ring-inset ring-red-200">{late(p) === 1 ? "1 day late" : `${late(p)} days late`}</span>}
                    {p.onDncList && p.bucket !== "dnc" && <span className="rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-800 ring-1 ring-inset ring-red-200">On do-not-call list</span>}
                  </p>
                  {board.splits.length > 0 && b?.group === "act" && <p className="mt-1 break-words text-sm text-slate-600">{board.splits.map(s => `${s.label}: ${p.values[s.key] ?? "Not known"}`).join(", ")}</p>}
                  {board.row.length > 0 && (() => { const shown = p.answers.filter(a => a.key && board.row.includes(a.key)); return shown.length ? <p className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-sm text-slate-800">{shown.map(a => <span key={a.key}><span className="text-slate-500">{a.label}:</span> {a.value}</span>)}</p> : null; })()}
                  <ChildrenLines person={p} />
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

const HAPPY_TONE: Record<string, string> = { Yes: "bg-green-50 text-green-800 ring-green-200", Somewhat: "bg-amber-50 text-amber-800 ring-amber-200", No: "bg-red-50 text-red-800 ring-red-200" };
/**
 * A parent called about several children: one line per child, with what the parent said about that child, so the Principal sees
 * exactly which child needs attention. The rating and updates stay one answer for the family.
 */
export function ChildrenLines({ person }: { person: Person }) {
  const kids = familyOf(person.details);
  const said = (i: number) => ({ happy: person.values[`child${i + 1}_happy`], notes: person.values[`child${i + 1}_notes`] });
  if (kids.length < 2 || !kids.some((_, i) => said(i).happy || said(i).notes)) return null;
  return (
    <ul aria-label={`Children of ${person.name}`} className="mt-2 space-y-1 rounded-lg bg-slate-50 p-2 text-sm">
      {kids.map((k, i) => {
        const { happy, notes } = said(i);
        return (
          <li key={`${k.name}-${i}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="font-medium text-slate-800">{k.name}</span>
            {k.stage && <span className="text-xs text-slate-500">{k.stage}</span>}
            {happy ? <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${HAPPY_TONE[happy] ?? "bg-white text-slate-700 ring-slate-200"}`}>{happy === "Yes" ? "Happy" : happy === "No" ? "Not happy" : "Somewhat happy"}</span>
              : <span className="text-xs text-slate-500">Not asked</span>}
            {notes && <span className="min-w-0 break-words text-slate-700">{notes}</span>}
          </li>);
      })}
    </ul>);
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
