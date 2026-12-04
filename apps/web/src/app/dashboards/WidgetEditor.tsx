"use client";
import { useState, useTransition } from "react";
import { DATA_SOURCES, GROUP_BY, METRICS, WIDGET_TYPES, type WidgetConfig } from "@botbricks/core";
import { previewWidgetAction } from "./actions";
import { WidgetBody, type WidgetData } from "./WidgetView";

export interface EditorMeta {
  agents: { id: string; name: string }[];
  campaigns: { id: string; name: string }[];
  fields: { key: string; label: string; type: string }[];
  columns: string[];
}
type FilterRow = { field: string; op: string; value: string };
const OPS = ["eq", "neq", "gt", "gte", "lt", "lte", "in"] as const;
const PRESETS = ["today", "7d", "30d", "this_month", "custom"] as const;
const FIELD_METRICS = ["count_field_value", "sum_field", "avg_field"];
const inputCls = "w-full rounded border border-slate-300 bg-white px-2 py-1 text-sm";

function toFilterValue(op: string, raw: string): string | number | (string | number)[] {
  if (op === "in") return raw.split(",").map(s => s.trim()).filter(Boolean);
  if (["gt", "gte", "lt", "lte"].includes(op) && raw.trim() !== "" && !Number.isNaN(Number(raw))) return Number(raw);
  return raw;
}

export function WidgetEditor({ initial, meta, scope, onSave, onCancel }: {
  initial: WidgetConfig | null; meta: EditorMeta; scope: { agentId?: string; branchId?: string };
  onSave: (config: WidgetConfig) => Promise<string | null>; onCancel: () => void;
}) {
  const [type, setType] = useState<string>(initial?.type ?? "kpi");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [kind, setKind] = useState<string>(initial?.source.kind ?? "tenant");
  const [sourceId, setSourceId] = useState(initial?.source.id ?? "");
  const [metric, setMetric] = useState<string>(initial?.metric ?? "count_calls");
  const [fieldKey, setFieldKey] = useState(initial?.fieldKey ?? "");
  const [groupBy, setGroupBy] = useState<string>(initial?.groupBy ?? "none");
  const [preset, setPreset] = useState<string>(initial?.dateRange.preset ?? "7d");
  const [from, setFrom] = useState(initial?.dateRange.from ?? "");
  const [to, setTo] = useState(initial?.dateRange.to ?? "");
  const [text, setText] = useState(initial?.text ?? "");
  const [filters, setFilters] = useState<FilterRow[]>((initial?.filters ?? []).map(f => ({ field: f.field, op: f.op, value: Array.isArray(f.value) ? f.value.join(",") : String(f.value) })));
  const [preview, setPreview] = useState<{ config: WidgetConfig; data: WidgetData } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const build = (): unknown => ({
    type, title: title.trim(), source: kind !== "tenant" && sourceId ? { kind, id: sourceId } : { kind },
    metric, ...(fieldKey && (FIELD_METRICS.includes(metric) || groupBy === "field" || metric === "conversion_rate") ? { fieldKey } : {}),
    groupBy, filters: filters.filter(f => f.field).map(f => ({ field: f.field, op: f.op, value: toFilterValue(f.op, f.value) })),
    dateRange: preset === "custom" ? { preset, from, to } : { preset }, ...(type === "note" ? { text } : {}),
  });

  const doPreview = () => start(async () => {
    setError(null);
    const cfg = build();
    const r = await previewWidgetAction(cfg, scope);
    if (r.ok) setPreview({ config: cfg as WidgetConfig, data: { result: r.result } }); else { setPreview(null); setError(r.error); }
  });
  const doSave = () => start(async () => {
    setError(null);
    const e = await onSave(build() as WidgetConfig);
    if (e) setError(e);
  });
  const sources = kind === "agent" ? meta.agents : kind === "campaign" ? meta.campaigns : [];

  return <div className="space-y-3 rounded-lg border bg-white p-4 shadow-sm" aria-label="Widget editor">
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <label className="text-xs">Title<input className={inputCls} value={title} onChange={e => setTitle(e.target.value)} maxLength={120} /></label>
      <label className="text-xs">Widget<select className={inputCls} value={type} onChange={e => setType(e.target.value)}>{WIDGET_TYPES.map(t => <option key={t}>{t}</option>)}</select></label>
      <label className="text-xs">Data source<select className={inputCls} value={kind} onChange={e => { setKind(e.target.value); setSourceId(""); }}>{DATA_SOURCES.map(s => <option key={s}>{s}</option>)}</select></label>
      <label className="text-xs">{kind === "agent" ? "Agent" : kind === "campaign" ? "Campaign" : "Specific item"}
        <select className={inputCls} value={sourceId} onChange={e => setSourceId(e.target.value)} disabled={!sources.length}><option value="">All</option>{sources.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label className="text-xs">Metric<select className={inputCls} value={metric} onChange={e => setMetric(e.target.value)}>{METRICS.map(m => <option key={m}>{m}</option>)}</select></label>
      <label className="text-xs">Data field<select className={inputCls} value={fieldKey} onChange={e => setFieldKey(e.target.value)}><option value="">(none)</option>{meta.fields.map(f => <option key={f.key} value={f.key}>{f.label} ({f.key})</option>)}</select></label>
      <label className="text-xs">Group by<select className={inputCls} value={groupBy} onChange={e => setGroupBy(e.target.value)}>{GROUP_BY.map(g => <option key={g}>{g}</option>)}</select></label>
      <label className="text-xs">Date range (IST)<select className={inputCls} value={preset} onChange={e => setPreset(e.target.value)}>{PRESETS.map(p => <option key={p}>{p}</option>)}</select></label>
      {preset === "custom" && <><label className="text-xs">From<input type="date" className={inputCls} value={from} onChange={e => setFrom(e.target.value)} /></label>
        <label className="text-xs">To<input type="date" className={inputCls} value={to} onChange={e => setTo(e.target.value)} /></label></>}
    </div>
    {type === "note" && <label className="block text-xs">Note text<textarea className={inputCls} rows={3} maxLength={2000} value={text} onChange={e => setText(e.target.value)} /></label>}
    <fieldset className="space-y-2"><legend className="text-xs font-medium">Filters</legend>
      {filters.map((f, i) => <div key={i} className="flex gap-2">
        <select aria-label="Filter field" className={inputCls} value={f.field} onChange={e => setFilters(filters.map((x, j) => j === i ? { ...x, field: e.target.value } : x))}>
          <option value="">(field)</option>{meta.columns.map(c => <option key={c}>{c}</option>)}{meta.fields.map(d => <option key={d.key} value={d.key}>{d.label} ({d.key})</option>)}</select>
        <select aria-label="Operator" className={inputCls} value={f.op} onChange={e => setFilters(filters.map((x, j) => j === i ? { ...x, op: e.target.value } : x))}>{OPS.map(o => <option key={o}>{o}</option>)}</select>
        <input aria-label="Value" className={inputCls} placeholder={f.op === "in" ? "a, b, c" : "value"} value={f.value} onChange={e => setFilters(filters.map((x, j) => j === i ? { ...x, value: e.target.value } : x))} />
        <button type="button" className="px-2 text-slate-500" aria-label="Remove filter" onClick={() => setFilters(filters.filter((_, j) => j !== i))}>x</button></div>)}
      {filters.length < 10 && <button type="button" className="text-xs text-brand" onClick={() => setFilters([...filters, { field: "", op: "eq", value: "" }])}>+ Add filter</button>}
    </fieldset>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {preview && <div className="h-56 rounded border p-2"><WidgetBody config={preview.config} data={preview.data} /></div>}
    <div className="flex gap-2">
      <button type="button" disabled={pending} onClick={doPreview} className="rounded border px-3 py-1 text-sm">Preview</button>
      <button type="button" disabled={pending || !title.trim()} onClick={doSave} className="rounded bg-brand px-3 py-1 text-sm text-white disabled:opacity-50">{initial ? "Save widget" : "Add widget"}</button>
      <button type="button" onClick={onCancel} className="rounded px-3 py-1 text-sm text-slate-600">Cancel</button></div>
  </div>;
}
