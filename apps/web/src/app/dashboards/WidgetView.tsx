"use client";
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatInr } from "@botbricks/core";
import type { WidgetConfig } from "@botbricks/core";
import type { WidgetResult } from "@botbricks/dashboards";

export type WidgetData = { result: WidgetResult } | { error: string };
const COLORS = ["#1d4ed8", "#0f766e", "#b45309", "#7c3aed", "#be123c", "#0369a1", "#4d7c0f", "#a21caf"];
type Row = { label: string; value: number | null };

export function formatValue(v: number | null | undefined, unit: WidgetResult["unit"]): string {
  if (v === null || v === undefined) return "-";
  const n = Number.isInteger(v) ? String(v) : v.toFixed(2);
  switch (unit) {
    case "rupees": return `Rs ${n}`;
    case "minutes": return `${n} min`;
    case "seconds": return `${n} s`;
    case "percent": return `${n}%`;
    default: return n;
  }
}
const rowsOf = (r: WidgetResult): Row[] => (r.rows as { label: unknown; value: number | null }[]).map(x => ({ label: String(x.label), value: x.value }));

function Empty({ text = "No data for this period" }: { text?: string }) { return <div className="flex h-full items-center justify-center text-sm text-slate-500">{text}</div>; }

export function WidgetBody({ config, data }: { config: WidgetConfig; data: WidgetData }) {
  if (config.type === "note") return <p className="whitespace-pre-wrap text-sm text-slate-700">{config.text ?? ""}</p>;
  if ("error" in data) return <div role="alert" className="text-sm text-red-700">{data.error}</div>;
  const r = data.result;
  switch (config.type) {
    case "kpi": return <div className="flex h-full flex-col justify-center"><div className="text-4xl font-semibold text-brand-dark">{formatValue(r.value, r.unit)}</div></div>;
    case "line": return <LineView rows={rowsOf(r)} />;
    case "bar": return <BarView rows={rowsOf(r)} />;
    case "pie": case "donut": case "outcome_breakdown": return <PieView rows={rowsOf(r)} donut={config.type !== "pie"} />;
    case "funnel": return <FunnelView rows={rowsOf(r)} />;
    case "leaderboard": return <Leaderboard rows={rowsOf(r)} unit={r.unit} />;
    case "table": return r.rows.length && "agent" in (r.rows[0] ?? {}) ? <CallsFeed result={r} /> : <GroupTable rows={rowsOf(r)} unit={r.unit} />;
    case "recent_calls": return <CallsFeed result={r} />;
    case "branch_map": return <BranchMap rows={r.rows as unknown as (Row & { lat: number | null; lng: number | null; city: string | null })[]} />;
    case "wallet_meter": return <Meter result={r} />;
    default: return null;
  }
}

function LineView({ rows }: { rows: Row[] }) {
  if (!rows.length) return <Empty />;
  return <ResponsiveContainer width="100%" height="100%"><LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" /><XAxis dataKey="label" fontSize={11} /><YAxis fontSize={11} allowDecimals={false} /><Tooltip />
    <Line type="monotone" dataKey="value" stroke={COLORS[0]} strokeWidth={2} dot={false} isAnimationActive={false} /></LineChart></ResponsiveContainer>;
}
function BarView({ rows }: { rows: Row[] }) {
  if (!rows.length) return <Empty />;
  return <ResponsiveContainer width="100%" height="100%"><BarChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" /><XAxis dataKey="label" fontSize={11} interval={0} /><YAxis fontSize={11} allowDecimals={false} /><Tooltip />
    <Bar dataKey="value" fill={COLORS[0]} isAnimationActive={false} /></BarChart></ResponsiveContainer>;
}
function PieView({ rows, donut }: { rows: Row[]; donut: boolean }) {
  const data = rows.filter(r => (r.value ?? 0) > 0);
  if (!data.length) return <Empty />;
  return <div className="flex h-full items-center gap-2"><div className="h-full min-w-0 flex-1"><ResponsiveContainer width="100%" height="100%"><PieChart>
    <Pie data={data} dataKey="value" nameKey="label" innerRadius={donut ? "55%" : 0} outerRadius="90%" isAnimationActive={false}>{data.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Pie><Tooltip /></PieChart></ResponsiveContainer></div>
    <ul className="w-2/5 space-y-0.5 text-xs">{data.map((d, i) => <li key={d.label} className="flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm" style={{ background: COLORS[i % COLORS.length] }} /><span className="truncate">{d.label}</span><span className="ml-auto tabular-nums">{d.value}</span></li>)}</ul></div>;
}
function Bars({ rows, unit }: { rows: Row[]; unit: WidgetResult["unit"] }) {
  const max = Math.max(1, ...rows.map(r => r.value ?? 0));
  return <ul className="space-y-1.5 text-sm">{rows.map(r => <li key={r.label}>
    <div className="flex justify-between"><span className="truncate">{r.label}</span><span className="tabular-nums">{formatValue(r.value, unit)}</span></div>
    <div className="h-2 rounded bg-slate-100"><div className="h-2 rounded bg-brand" style={{ width: `${((r.value ?? 0) / max) * 100}%` }} /></div></li>)}</ul>;
}
function FunnelView({ rows }: { rows: Row[] }) {
  const top = Math.max(1, rows[0]?.value ?? 1);
  return <ul className="space-y-1.5">{rows.map((r, i) => <li key={r.label} className="mx-auto rounded py-1 text-center text-xs text-white" style={{ width: `${Math.max(12, ((r.value ?? 0) / top) * 100)}%`, background: COLORS[i % COLORS.length] }}>{r.label}: {r.value ?? 0}</li>)}</ul>;
}
function Leaderboard({ rows, unit }: { rows: Row[]; unit: WidgetResult["unit"] }) {
  if (!rows.length) return <Empty />;
  return <ol className="space-y-1 text-sm">{rows.slice(0, 10).map((r, i) => <li key={r.label} className="flex items-center gap-2"><span className="w-5 text-right text-slate-500">{i + 1}</span><span className="truncate">{r.label}</span><span className="ml-auto font-medium tabular-nums">{formatValue(r.value, unit)}</span></li>)}</ol>;
}
function GroupTable({ rows, unit }: { rows: Row[]; unit: WidgetResult["unit"] }) {
  if (!rows.length) return <Empty />;
  return <table className="w-full text-sm"><tbody>{rows.map(r => <tr key={r.label} className="border-b last:border-0"><td className="py-1">{r.label}</td><td className="py-1 text-right tabular-nums">{formatValue(r.value, unit)}</td></tr>)}</tbody></table>;
}
function CallsFeed({ result }: { result: WidgetResult }) {
  const rows = result.rows as { id: string; at: string; agent: string; status: string; outcome: string | null; duration_sec: number | null; summary: string | null }[];
  if (!rows.length) return <Empty text="No calls yet" />;
  return <table className="w-full text-xs"><thead className="text-left text-slate-500"><tr><th className="py-1">When (IST)</th><th>Agent</th><th>Status</th><th>Outcome</th><th className="text-right">Sec</th></tr></thead>
    <tbody>{rows.map(r => <tr key={r.id} className="border-t"><td className="py-1">{new Date(r.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "short", timeStyle: "short" })}</td><td>{r.agent}</td><td>{r.status}</td><td>{r.outcome ?? "-"}</td><td className="text-right tabular-nums">{r.duration_sec ?? 0}</td></tr>)}</tbody></table>;
}
function BranchMap({ rows }: { rows: (Row & { lat: number | null; lng: number | null; city: string | null })[] }) {
  const pts = rows.filter(r => r.lat !== null && r.lng !== null);
  if (!pts.length) return rows.length ? <Leaderboard rows={rows} unit="count" /> : <Empty />;
  const lats = pts.map(p => p.lat as number), lngs = pts.map(p => p.lng as number);
  const [minLa, maxLa, minLn, maxLn] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
  const max = Math.max(1, ...pts.map(p => p.value ?? 0));
  const x = (lng: number) => 30 + (maxLn === minLn ? 0.5 : (lng - minLn) / (maxLn - minLn)) * 240;
  const y = (lat: number) => 110 - (maxLa === minLa ? 0.5 : (lat - minLa) / (maxLa - minLa)) * 90;
  return <svg viewBox="0 0 300 130" className="h-full w-full" role="img" aria-label="Branch map">
    {pts.map(p => <g key={p.label}><circle cx={x(p.lng as number)} cy={y(p.lat as number)} r={6 + ((p.value ?? 0) / max) * 12} fill="#1d4ed8" fillOpacity={0.55} />
      <text x={x(p.lng as number)} y={y(p.lat as number) + 3} textAnchor="middle" fontSize="9" fill="#fff">{p.value ?? 0}</text>
      <text x={x(p.lng as number)} y={y(p.lat as number) + 24} textAnchor="middle" fontSize="8" fill="#334155">{p.label}</text></g>)}</svg>;
}
function Meter({ result }: { result: WidgetResult }) {
  const r = (result.rows[0] ?? {}) as { balance_paise: number; low_threshold_paise: number; bundled_minutes_remaining: number; minutes_used: number; low: boolean };
  const pct = r.low_threshold_paise > 0 ? Math.min(100, (r.balance_paise / (r.low_threshold_paise * 4)) * 100) : 100;
  return <div className="space-y-2 text-sm">
    <div className="flex justify-between"><span>Wallet balance</span><span className={`font-semibold ${r.low ? "text-red-700" : ""}`}>{formatInr(r.balance_paise)}</span></div>
    <div className="h-2 rounded bg-slate-100"><div className={`h-2 rounded ${r.low ? "bg-red-600" : "bg-green-600"}`} style={{ width: `${pct}%` }} /></div>
    {r.low && <p className="text-xs text-red-700">Low balance: top up so calls do not stop.</p>}
    <div className="flex justify-between"><span>Minutes used</span><span className="tabular-nums">{r.minutes_used}</span></div>
    <div className="flex justify-between"><span>Bundled minutes left</span><span className="tabular-nums">{r.bundled_minutes_remaining}</span></div></div>;
}
