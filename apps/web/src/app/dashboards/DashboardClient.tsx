"use client";
import "react-grid-layout/css/styles.css";
import ReactGridLayout, { useContainerWidth, verticalCompactor } from "react-grid-layout";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import type { WidgetConfig } from "@botbricks/core";
import {
  addWidgetAction, deleteDashboardAction, deleteViewAction, duplicateDashboardAction, removeWidgetAction, renameDashboardAction, saveLayoutAction,
  saveViewAction, setHomeAction, setRoleDefaultAction, setSharedAction, updateWidgetAction,
} from "./actions";
import { AiBuilder, AskBox, InsightsPanel } from "./AiPanels";
import { WidgetEditor, type EditorMeta } from "./WidgetEditor";
import { WidgetBody, type WidgetData } from "./WidgetView";

export interface ClientWidget { id: string; config: WidgetConfig; layout: { x: number; y: number; w: number; h: number }; data: WidgetData }
export interface ClientDashboard { id: string; name: string; agentId: string | null; branchId: string | null; shared: boolean; shareToken: string | null; isHome: boolean }
export interface ClientView { id: string; name: string; branchId: string | null }
type Item = { i: string; x: number; y: number; w: number; h: number };

export default function DashboardClient({ dashboard, widgets, canEdit, meta, branches, branchId, views, showAi }: {
  dashboard: ClientDashboard; widgets: ClientWidget[]; canEdit: boolean; meta: EditorMeta;
  branches: { id: string; name: string }[]; branchId: string | undefined; views: ClientView[]; showAi: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [editMode, setEditMode] = useState(false);
  const edit = canEdit && editMode;
  const [name, setName] = useState(dashboard.name);
  const initial = useMemo<Item[]>(() => widgets.map(w => ({ i: w.id, ...w.layout })), [widgets]);
  const [layout, setLayout] = useState<Item[]>(initial);
  useEffect(() => { setLayout(initial); }, [initial]);
  const { width, containerRef, mounted } = useContainerWidth();
  const dirty = JSON.stringify(layout.map(l => [l.i, l.x, l.y, l.w, l.h]).sort()) !== JSON.stringify(initial.map(l => [l.i, l.x, l.y, l.w, l.h]).sort());
  const scope = { agentId: dashboard.agentId ?? undefined, branchId };
  const base = `/dashboards/${dashboard.id}`;

  const run = (fn: () => Promise<{ ok: boolean; error?: string } | void>, done?: string) => start(async () => {
    const r = await fn();
    if (r && !r.ok) setMsg(r.error ?? "Failed"); else { setMsg(done ?? null); router.refresh(); }
  });
  const addConfig = async (config: WidgetConfig) => { const r = await addWidgetAction(dashboard.id, config); if (r.ok) { setEditing(null); router.refresh(); return null; } return r.error; };
  const saveConfig = (id: string) => async (config: WidgetConfig) => { const r = await updateWidgetAction(dashboard.id, id, config); if (r.ok) { setEditing(null); router.refresh(); return null; } return r.error; };
  const shareUrl = dashboard.shareToken && typeof window !== "undefined" ? `${window.location.origin}/dashboards/shared/${dashboard.shareToken}` : null;
  const editingWidget = editing && editing !== "new" ? widgets.find(w => w.id === editing) : undefined;

  return <div className="space-y-5">
    <div className="flex flex-wrap items-center gap-3">
      {edit ? <input aria-label="Dashboard name" className="input max-w-md font-display text-2xl font-bold" value={name} maxLength={120}
        onChange={e => setName(e.target.value)} onBlur={() => { if (name.trim() && name !== dashboard.name) run(() => renameDashboardAction(dashboard.id, name)); }} />
        : <h1 className="page-title">{dashboard.name}</h1>}
      {dashboard.isHome && <span className="badge-green">Home</span>}
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {branches.length > 0 && <select aria-label="Branch" className="input w-auto" value={branchId ?? ""} onChange={e => router.push(e.target.value ? `${base}?branch=${e.target.value}` : base)}>
          <option value="">All branches</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}
        {views.length > 0 && <select aria-label="Saved views" className="input w-auto" value="" onChange={e => { const v = views.find(x => x.id === e.target.value); if (v) router.push(v.branchId ? `${base}?branch=${v.branchId}` : base); }}>
          <option value="">Saved views</option>{views.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</select>}
        {canEdit && !editMode && <button type="button" className="btn-secondary" onClick={() => setEditMode(true)}>Edit dashboard</button>}
        {edit && <button type="button" className="btn-primary" disabled={pending} onClick={() => { if (dirty) run(() => saveLayoutAction(dashboard.id, layout), "Layout saved"); setEditing(null); setEditMode(false); }}>Done editing</button>}
      </div>
    </div>

    {edit && <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-brand-200 bg-brand-50/60 p-3 text-sm">
      <span className="mr-1 font-medium text-brand-800">Editing: drag charts by their title to move them, drag a corner to resize.</span>
      <button type="button" className="btn-primary" onClick={() => setEditing("new")}>Add a chart</button>
      <details className="relative">
        <summary className="btn-secondary cursor-pointer list-none">More</summary>
        <div className="absolute right-0 z-20 mt-1 flex w-64 flex-col gap-1 rounded-xl border border-slate-200 bg-white p-2 shadow-lift">
          <button type="button" className="rounded-lg px-3 py-2 text-left hover:bg-slate-50" onClick={() => { const n = window.prompt("Name this view (it remembers the current branch filter)"); if (n) run(() => saveViewAction(dashboard.id, n, branchId ?? null), "View saved"); }}>Save as a view</button>
          <button type="button" className="rounded-lg px-3 py-2 text-left hover:bg-slate-50" onClick={() => run(() => setSharedAction(dashboard.id, !dashboard.shared))}>{dashboard.shared ? "Stop sharing" : "Share a read-only link"}</button>
          {!dashboard.agentId && !dashboard.isHome && <button type="button" className="rounded-lg px-3 py-2 text-left hover:bg-slate-50" onClick={() => run(() => setHomeAction(dashboard.id))}>Make this my home dashboard</button>}
          <select aria-label="Default dashboard for role" className="input" value="" onChange={e => { if (e.target.value) run(() => setRoleDefaultAction(dashboard.id, e.target.value as "viewer"), "Default set"); }}>
            <option value="">Make default for...</option><option value="tenant_admin">Admins</option><option value="agent_manager">Agent managers</option><option value="viewer">Viewers</option></select>
          <form action={duplicateDashboardAction}><input type="hidden" name="id" value={dashboard.id} /><button className="w-full rounded-lg px-3 py-2 text-left hover:bg-slate-50">Duplicate</button></form>
          <form data-no-pending action={deleteDashboardAction} onSubmit={e => { if (!window.confirm("Delete this dashboard?")) e.preventDefault(); }}><input type="hidden" name="id" value={dashboard.id} /><button className="w-full rounded-lg px-3 py-2 text-left text-red-700 hover:bg-red-50">Delete dashboard</button></form>
        </div>
      </details>
    </div>}
    {shareUrl && canEdit && <p className="text-xs text-slate-600">Anyone signed in to your organisation can open: <code className="select-all">{shareUrl}</code></p>}
    {views.length > 0 && edit && <p className="text-xs text-slate-500">Saved views: {views.map(v => <span key={v.id} className="mr-2">{v.name} <button type="button" className="text-red-600" aria-label={`Delete view ${v.name}`} onClick={() => run(() => deleteViewAction(dashboard.id, v.id))}>x</button></span>)}</p>}
    {msg && <p role="status" className="text-sm text-slate-700">{msg}</p>}

    {edit && editing === "new" && <div className="space-y-3"><AiBuilder onAdd={addConfig} /><WidgetEditor initial={null} meta={meta} scope={scope} onSave={addConfig} onCancel={() => setEditing(null)} /></div>}
    {edit && editingWidget && <WidgetEditor initial={editingWidget.config} meta={meta} scope={scope} onSave={saveConfig(editingWidget.id)} onCancel={() => setEditing(null)} />}

    <div ref={containerRef}>
      {widgets.length === 0 && <p className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">{canEdit ? "This dashboard has no charts yet. Click Edit dashboard, then Add a chart." : "This dashboard has no charts yet."}</p>}
      {mounted && widgets.length > 0 && <ReactGridLayout width={width} layout={layout} gridConfig={{ cols: 12, rowHeight: 40 }} compactor={verticalCompactor}
        dragConfig={{ enabled: edit, handle: ".drag-handle" }} resizeConfig={{ enabled: edit }}
        onLayoutChange={l => setLayout(l.map(x => ({ i: x.i, x: x.x, y: x.y, w: x.w, h: x.h })))}>
        {widgets.map(w => <div key={w.id} className={`flex flex-col overflow-hidden rounded-2xl border bg-white shadow-soft ${edit ? "border-brand-200 ring-1 ring-brand-100" : "border-slate-200/80"}`}>
          <div className={`flex items-center gap-2 px-4 pt-3 pb-1 ${edit ? "drag-handle cursor-move" : ""}`}>
            <span className="truncate text-sm font-semibold text-slate-700">{w.config.title}</span>
            {edit && <span className="ml-auto flex gap-1 text-xs">
              <button type="button" className="text-brand" onClick={() => setEditing(w.id)}>Edit</button>
              <button type="button" className="text-red-600" onClick={() => { if (window.confirm("Remove this widget?")) run(() => removeWidgetAction(dashboard.id, w.id)); }}>Remove</button></span>}
          </div>
          <div className="min-h-0 flex-1 overflow-auto px-4 pb-3"><WidgetBody config={w.config} data={w.data} /></div>
        </div>)}
      </ReactGridLayout>}
    </div>

    {showAi && <div className="grid gap-4 lg:grid-cols-2"><InsightsPanel /><AskBox /></div>}
  </div>;
}
