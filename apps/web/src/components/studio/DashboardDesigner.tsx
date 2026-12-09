"use client";
import { useState } from "react";
import Link from "next/link";
import { boardProblems, samplePeople, splitCounts, type Board } from "@/lib/dashboards/board";
import { saveDashboardAction, publishDashboardAction } from "@/app/studio/actions";

interface Pick { key: string; label: string; type?: string; options?: string[] }
const field = "input";

/** Design what the business sees after the calls: lists, ticks, charts and what each row shows. Saved as a draft. */
export default function DashboardDesigner({ agentId, initial, suggestion, outcomes, closed, answers, owner, live, changed, readOnly }: {
  agentId: string; initial: Board; suggestion: Board; outcomes: string[]; closed: string[]; answers: Pick[]; owner: boolean; live: boolean; changed: boolean; readOnly: boolean;
}) {
  const [b, setB] = useState<Board>(initial);
  const set = <K extends keyof Board>(k: K, v: Board[K]) => setB(p => ({ ...p, [k]: v }));
  const open = outcomes.filter(o => !closed.includes(o));
  // The shown order: what is chosen, then any list that is missing from it.
  const order = [...b.order.filter(o => open.includes(o)), ...open.filter(o => !b.order.includes(o))];
  const move = (i: number, d: number) => { const n = [...order], j = i + d; if (j < 0 || j >= n.length) return; [n[i], n[j]] = [n[j]!, n[i]!]; set("order", n); };
  const shown = (o: string) => b.labels[o] || o;
  const marks = [...b.marks, ...Array(Math.max(0, 4 - b.marks.length)).fill("")] as string[];
  const rowAll = b.row.length === 0;
  const toggleRow = (k: string) => set("row", rowAll ? answers.map(a => a.key).filter(x => x !== k) : b.row.includes(k) ? b.row.filter(x => x !== k) : [...b.row, k]);
  const bandsText = (i: number) => (b.splits[i]?.bands ?? []).map(x => `${x[0]}, ${x[1]}, ${x[2]}`).join("\n");
  const setSplit = (i: number, patch: Partial<Board["splits"][number]>) => set("splits", b.splits.map((s, j) => j === i ? { ...s, ...patch } : s));
  const clean: Board = { ...b, order, marks: b.marks.filter(m => m.trim()), splits: b.splits.filter(s => s.key && s.label.trim()) };

  const problems = boardProblems(b, outcomes, answers.map(a => a.key));
  const sample = samplePeople([...order, ...closed], answers);
  const sampleBy = (o: string) => sample.filter(p => p.result === o);
  return (
    <div className="space-y-5">
      {problems.length > 0 && (
        <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-semibold">This dashboard no longer matches the agent</p>
          <ul className="mt-1 list-disc pl-5">{problems.map(t => <li key={t}>{t}</li>)}</ul>
          <p className="mt-1">Change or remove these below, then save.</p>
        </div>)}
      <section className="card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="card-title">What is this dashboard for?</h2>
          {!readOnly && <button type="button" className="btn-secondary" onClick={() => setB(suggestion)}>Suggest from the agent</button>}
        </div>
        <label className="mt-3 block"><span className="label">The goal, in one line</span>
          <input className={field} maxLength={200} value={b.goal ?? ""} onChange={e => set("goal", e.target.value || undefined)} placeholder="Find parents ready to visit, and call back the rest" /></label>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <label className="block"><span className="label">A key date (optional)</span><input className={field} maxLength={80} value={b.eventName ?? ""} onChange={e => set("eventName", e.target.value || undefined)} placeholder="Open day" /></label>
          <label className="block"><span className="label">Its date</span><input className={field} type="date" value={b.eventDate ?? ""} onChange={e => set("eventDate", e.target.value || undefined)} /></label>
          <label className="block"><span className="label">Counts as &quot;said yes&quot;</span>
            <select className={field} value={b.yes ?? ""} onChange={e => set("yes", e.target.value || undefined)}><option value="">None</option>{outcomes.map(o => <option key={o}>{o}</option>)}</select></label>
        </div>
      </section>

      <section className="card">
        <h2 className="card-title">The to-do lists, in order</h2>
        <p className="mt-1 text-sm text-slate-600">What your staff should do for each list, from the top. Rename a list in plain words and say what to do.</p>
        {order.length === 0 && <p className="mt-2 text-sm text-slate-500">This agent has no results to sort calls into yet. Add them on the Details to note tab.</p>}
        <ol className="mt-3 space-y-3">
          {order.map((o, i) => (
            <li key={o} className="rounded-xl border border-slate-200 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-6 text-sm tabular-nums text-slate-500">{i + 1}.</span>
                <input className={field + " min-w-[10rem] flex-1"} aria-label={`Name of the list for ${o}`} value={b.labels[o] ?? ""} maxLength={60} placeholder={o}
                  onChange={e => {
                    const was = shown(o), next = e.target.value || o, labels = { ...b.labels } as Record<string, string>;
                    if (e.target.value) labels[o] = e.target.value; else delete labels[o];
                    const notes = { ...b.notes };
                    // The notes belong to the list, so they follow it when it is renamed.
                    if (notes[was] && was !== next) { notes[next] = { ...notes[next], ...notes[was] }; delete notes[was]; }
                    setB(p => ({ ...p, labels, notes }));
                  }} />
                <button type="button" className="rounded border border-slate-300 px-2 py-1 text-sm disabled:opacity-40" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${shown(o)} up`}>Up</button>
                <button type="button" className="rounded border border-slate-300 px-2 py-1 text-sm disabled:opacity-40" disabled={i === order.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${shown(o)} down`}>Down</button>
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <input className={field} aria-label={`Who is in ${shown(o)}`} maxLength={160} placeholder="Who is in this list" value={b.notes[shown(o)]?.when ?? ""}
                  onChange={e => set("notes", { ...b.notes, [shown(o)]: { ...b.notes[shown(o)], when: e.target.value || undefined } })} />
                <input className={field} aria-label={`What to do for ${shown(o)}`} maxLength={160} placeholder="What your staff should do" value={b.notes[shown(o)]?.todo ?? ""}
                  onChange={e => set("notes", { ...b.notes, [shown(o)]: { ...b.notes[shown(o)], todo: e.target.value || undefined } })} />
              </div>
            </li>))}
        </ol>
      </section>

      <section className="card">
        <h2 className="card-title">Ticks for your staff</h2>
        <p className="mt-1 text-sm text-slate-600">Up to four steps staff tick on a person, in the order they happen. For example: Called back, Visit booked, Visited.</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-4">
          {marks.map((m, i) => <input key={i} className={field} aria-label={`Tick ${i + 1}`} maxLength={40} value={m} placeholder={`Tick ${i + 1}`}
            onChange={e => set("marks", marks.map((x, j) => j === i ? e.target.value : x))} />)}
        </div>
        <label className="mt-3 block max-w-xs"><span className="label">The tick that finishes a person</span>
          <select className={field} value={b.closeMark ?? ""} onChange={e => set("closeMark", e.target.value || undefined)}><option value="">None</option>{b.marks.filter(m => m.trim()).map(m => <option key={m}>{m}</option>)}</select></label>
      </section>

      <section className="card">
        <h2 className="card-title">Charts of the answers</h2>
        <p className="mt-1 text-sm text-slate-600">Count the people who said yes, split by any detail the agent notes. Up to four charts.</p>
        {answers.length === 0 && <p className="mt-2 text-sm text-slate-500">No details are noted yet. Add them on the Details to note tab.</p>}
        <ul className="mt-3 space-y-3">
          {b.splits.map((s, i) => (
            <li key={i} className="rounded-xl border border-slate-200 p-3">
              <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                <label className="block"><span className="label">Split by</span>
                  <select className={field} value={s.key} onChange={e => setSplit(i, { key: e.target.value, label: s.label || answers.find(a => a.key === e.target.value)?.label || "" })}>
                    <option value="">Choose…</option>{answers.map(a => <option key={a.key} value={a.key}>{a.label}</option>)}</select></label>
                <label className="block"><span className="label">Chart title</span><input className={field} maxLength={60} value={s.label} onChange={e => setSplit(i, { label: e.target.value })} /></label>
                <button type="button" className="pb-2 text-sm text-red-700 hover:underline" onClick={() => set("splits", b.splits.filter((_, j) => j !== i))}>Remove</button>
              </div>
              <details className="mt-2"><summary className="cursor-pointer text-sm text-brand">Group numbers into ranges (optional)</summary>
                <textarea className={field + " mt-2"} rows={3} defaultValue={bandsText(i)} aria-label="Ranges, one per line" placeholder={"Under 5 km, 0, 5\n5 to 10 km, 5.01, 10"}
                  onChange={e => setSplit(i, { bands: e.target.value.split("\n").flatMap((l): [string, number, number][] => { const [a, f, t] = l.split(",").map(x => x.trim()); return a && f !== undefined && t !== undefined && Number.isFinite(+f) && Number.isFinite(+t) ? [[a, +f, +t]] : []; }) })} />
                <p className="mt-1 text-xs text-slate-500">One per line: name, from, to.</p></details>
            </li>))}
        </ul>
        {b.splits.length < 4 && !readOnly && <button type="button" className="btn-secondary mt-3" onClick={() => set("splits", [...b.splits, { key: "", label: "" }])}>Add a chart</button>}
      </section>

      <section className="card">
        <h2 className="card-title">What shows on each person</h2>
        <p className="mt-1 text-sm text-slate-600">Tick the answers to show on a person&apos;s row. Showing fewer keeps the list easy to read.</p>
        <div className="mt-2 grid gap-1 sm:grid-cols-2">
          {answers.map(a => <label key={a.key} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={rowAll || b.row.includes(a.key)} onChange={() => toggleRow(a.key)} />{a.label}</label>)}
        </div>
      </section>

      <section className="card" aria-labelledby="prev-h">
        <h2 id="prev-h" className="card-title">How it will look</h2>
        <p className="mt-1 text-sm text-slate-700">{clean.goal || "No goal written yet."}</p>
        <p className="mt-2 text-sm"><b>Lists:</b> {order.map(shown).join(", ") || "none"}{closed.length ? `. Closed: ${closed.join(", ")}` : ""}.</p>
        {clean.marks.length > 0 && <p className="text-sm"><b>Ticks:</b> {clean.marks.join(", ")}{clean.closeMark ? `, finished by "${clean.closeMark}"` : ""}.</p>}
        {clean.splits.length > 0 && <p className="text-sm"><b>Charts:</b> {clean.splits.map(s => s.label).join(", ")}.</p>}
        {clean.eventName && clean.eventDate && <p className="text-sm"><b>Key date:</b> {clean.eventName}, {clean.eventDate}.</p>}
        <p className="mt-2 text-sm text-slate-600">After saving, open the test dashboard to see it with real test calls.</p>
      </section>

      <section className="card" aria-labelledby="sample-h">
        <h2 id="sample-h" className="card-title">Preview with made-up people</h2>
        <p className="mt-1 text-sm text-slate-600">The numbers and answers below are invented, only to show the layout. Nothing here is saved or called.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {order.map(o => { const who = sampleBy(o), p = who[0]; return (
            <div key={o} className="rounded-xl border border-slate-200 p-3">
              <p className="flex items-center justify-between gap-2 font-semibold">{shown(o)}<span className="rounded-full bg-slate-100 px-2 text-sm tabular-nums">{who.length}</span></p>
              {b.notes[shown(o)]?.todo && <p className="text-xs text-slate-500">{b.notes[shown(o)]!.todo}</p>}
              {p && <p className="mt-2 text-sm"><b>{p.name}</b>{(rowAll ? answers : answers.filter(a => b.row.includes(a.key))).slice(0, 4).map(a => <span key={a.key} className="block text-slate-600">{a.label}: {p.values[a.key]}</span>)}</p>}
              {marks.some(m => m.trim()) && <p className="mt-2 flex flex-wrap gap-1">{b.marks.map(m => <span key={m} className="rounded border border-slate-300 px-1.5 text-xs">{m}</span>)}</p>}
            </div>); })}
        </div>
        {closed.length > 0 && <p className="mt-2 text-sm text-slate-600">Closed: {closed.map(o => `${o} (${sampleBy(o).length})`).join(", ")}</p>}
        {clean.splits.map(s => (
          <div key={s.key + s.label} className="mt-3"><p className="text-sm font-semibold">{s.label}</p>
            <ul className="mt-1 space-y-1">{splitCounts(s, sample.map(p => p.values[s.key])).map(r => (
              <li key={r.value} className="flex items-center gap-2 text-sm"><span className="w-32 truncate">{r.value}</span><span className="h-2 rounded bg-brand" style={{ width: `${r.count * 24}px` }} /><span className="tabular-nums text-slate-500">{r.count}</span></li>))}</ul></div>))}
      </section>

      {!readOnly && (
        <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center gap-3 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-lg sm:border">
          <form action={saveDashboardAction}>
            <input type="hidden" name="agentId" value={agentId} /><input type="hidden" name="board" value={JSON.stringify(clean)} />
            <button className="btn-primary">Save dashboard</button>
          </form>
          <Link href={`/agents/${agentId}/test-dashboard`} className="btn-secondary">Open the test dashboard</Link>
          {owner && live && changed && <form action={publishDashboardAction}><input type="hidden" name="agentId" value={agentId} /><button className="btn-secondary">Publish to the live dashboard</button></form>}
          {changed && <span className="text-xs text-slate-500">{live ? "Saved changes are not on the live dashboard yet." : "It goes live with the agent."}</span>}
        </div>)}
    </div>
  );
}
