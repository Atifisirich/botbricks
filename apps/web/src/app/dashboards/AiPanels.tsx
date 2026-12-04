"use client";
import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import type { WidgetConfig } from "@botbricks/core";
import type { AskAnswer, WeeklyInsights } from "@botbricks/dashboards";
import { aiWidgetAction, askAction, insightsAction } from "./actions";
import { WidgetBody, type WidgetData } from "./WidgetView";

const box = "rounded-lg border bg-white p-4 shadow-sm";

/** Prompt -> validated config -> preview -> user clicks Add. The model never saves anything itself. */
export function AiBuilder({ onAdd }: { onAdd: (config: WidgetConfig) => Promise<string | null> }) {
  const [prompt, setPrompt] = useState("");
  const [preview, setPreview] = useState<{ config: WidgetConfig; data: WidgetData } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const generate = () => start(async () => {
    setError(null); setPreview(null);
    const r = await aiWidgetAction(prompt);
    if (r.ok) setPreview({ config: r.config, data: { result: r.result } }); else setError(r.error);
  });
  const add = () => start(async () => {
    if (!preview) return;
    const e = await onAdd(preview.config);
    if (e) setError(e); else { setPreview(null); setPrompt(""); }
  });
  return <section className={box} aria-label="AI dashboard builder">
    <h3 className="mb-2 text-sm font-medium">Describe a widget (English, Hindi or Telugu)</h3>
    <div className="flex gap-2">
      <input className="w-full rounded border border-slate-300 px-2 py-1 text-sm" value={prompt} maxLength={1000} onChange={e => setPrompt(e.target.value)}
        placeholder="Show how many parents promised to pay fees this week, by grade" onKeyDown={e => { if (e.key === "Enter" && prompt.trim()) generate(); }} />
      <button type="button" disabled={pending || !prompt.trim()} onClick={generate} className="rounded bg-brand px-3 py-1 text-sm text-white disabled:opacity-50">Preview</button></div>
    {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    {preview && <div className="mt-3"><div className="mb-1 text-sm font-medium">{preview.config.title}</div>
      <div className="h-52 rounded border p-2"><WidgetBody config={preview.config} data={preview.data} /></div>
      <button type="button" disabled={pending} onClick={add} className="mt-2 rounded bg-green-700 px-3 py-1 text-sm text-white">Add to dashboard</button></div>}
  </section>;
}

export function InsightsPanel() {
  const [data, setData] = useState<WeeklyInsights | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { let live = true; insightsAction().then(r => { if (!live) return; if (r.ok) setData(r.insights); else setError(r.error); }); return () => { live = false; }; }, []);
  return <section className={box} aria-label="AI insights">
    <h3 className="mb-2 text-sm font-medium">This week</h3>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {!data && !error && <p className="text-sm text-slate-500">Working it out...</p>}
    {data && <><p className="text-sm">{data.summary}</p>
      {data.actions.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700">{data.actions.map(a => <li key={a.id}>{a.text}</li>)}</ul>}</>}
  </section>;
}

export function AskBox() {
  const [q, setQ] = useState("");
  const [ans, setAns] = useState<AskAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const go = () => start(async () => {
    setError(null); setAns(null);
    const r = await askAction(q);
    if (r.ok) setAns(r.answer); else setError(r.error);
  });
  return <section className={box} aria-label="Ask your data">
    <h3 className="mb-2 text-sm font-medium">Ask your data</h3>
    <div className="flex gap-2"><input className="w-full rounded border border-slate-300 px-2 py-1 text-sm" value={q} maxLength={500} onChange={e => setQ(e.target.value)}
      placeholder="Which grade has the most overdue fees?" onKeyDown={e => { if (e.key === "Enter" && q.trim()) go(); }} />
      <button type="button" disabled={pending || !q.trim()} onClick={go} className="rounded bg-brand px-3 py-1 text-sm text-white disabled:opacity-50">Ask</button></div>
    {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    {ans && <div className="mt-3 space-y-2"><p className="text-sm font-medium">{ans.answer.text}</p>
      <div className="h-40 rounded border p-2"><WidgetBody config={ans.chart.config} data={{ result: ans.chart.result }} /></div>
      <Link href={ans.link} className="text-sm text-brand">See the filtered rows</Link></div>}
  </section>;
}
