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

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-2">
      {canEdit ? <input aria-label="Dashboard name" className="rounded border border-transparent px-1 text-2xl font-semibold hover:border-slate-300" value={name} maxLength={120}
        onChange={e => setName(e.target.value)} onBlur={() => { if (name.trim() && name !== dashboard.name) run(() => renameDashboardAction(dashboard.id, name)); }} />
        : <h1 className="text-2xl font-semibold">{dashboard.name}</h1>}
      {dashboard.isHome && <span className="rounded bg-green-100 px-2 py-0.5 text-xs text-green-800">Home</span>}
      {!canEdit && <span className="rounded bg-slate-200 px-2 py-0.5 text-xs">Read-only</span>}
      <label className="ml-auto text-sm">Branch{" "}<select className="rounded border px-1 py-0.5" value={branchId ?? ""} onChange={e => router.push(e.target.value ? `${base}?branch=${e.target.value}` : base)}>
        <option value="">All branches</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      {views.length > 0 && <label className="text-sm">View{" "}<select className="rounded border px-1 py-0.5" value="" onChange={e => { const v = views.find(x => x.id === e.target.value); if (v) router.push(v.branchId ? `${base}?branch=${v.branchId}` : base); }}>
        <option value="">Saved views</option>{views.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label>}
    </div>

    {canEdit && <div className="flex flex-wrap items-center gap-2 text-sm">
      <button type="button" className="rounded bg-brand px-3 py-1 text-white" onClick={() => setEditing("new")}>+ Add widget</button>
      <button type="button" disabled={!dirty || pending} className="rounded border px-3 py-1 disabled:opacity-40" onClick={() => run(() => saveLayoutAction(dashboard.id, layout), "Layout saved")}>Save layout</button>
      <button type="button" className="rounded border px-3 py-1" onClick={() => { const n = window.prompt("Name this view (it remembers the current branch filter)"); if (n) run(() => saveViewAction(dashboard.id, n, branchId ?? null), "View saved"); }}>Save view</button>
      <button type="button" className="rounded border px-3 py-1" onClick={() => run(() => setSharedAction(dashboard.id, !dashboard.shared))}>{dashboard.shared ? "Stop sharing" : "Share read-only link"}</button>
      {!dashboard.agentId && !dashboard.isHome && <button type="button" className="rounded border px-3 py-1" onClick={() => run(() => setHomeAction(dashboard.id))}>Make home</button>}
      <select aria-label="Default dashboard for role" className="rounded border px-1 py-1" value="" onChange={e => { if (e.target.value) run(() => setRoleDefaultAction(dashboard.id, e.target.value as "viewer"), "Default set"); }}>
        <option value="">Set as default for...</option><option value="tenant_admin">Admins</option><option value="agent_manager">Agent managers</option><option value="viewer">Viewers</option></select>
      <form action={duplicateDashboardAction}><input type="hidden" name="id" value={dashboard.id} /><button className="rounded border px-3 py-1">Duplicate</button></form>
      <form data-no-pending action={deleteDashboardAction} onSubmit={e => { if (!window.confirm("Delete this dashboard?")) e.preventDefault(); }}><input type="hidden" name="id" value={dashboard.id} /><button className="rounded border border-red-300 px-3 py-1 text-red-700">Delete</button></form>
    </div>}
    {shareUrl && canEdit && <p className="text-xs text-slate-600">Anyone signed in to your organisation can open: <code className="select-all">{shareUrl}</code></p>}
    {views.length > 0 && canEdit && <p className="text-xs text-slate-500">Saved views: {views.map(v => <span key={v.id} className="mr-2">{v.name} <button type="button" className="text-red-600" aria-label={`Delete view ${v.name}`} onClick={() => run(() => deleteViewAction(dashboard.id, v.id))}>x</button></span>)}</p>}
    {msg && <p role="status" className="text-sm text-slate-700">{msg}</p>}

    {canEdit && editing === "new" && <div className="space-y-3"><AiBuilder onAdd={addConfig} /><WidgetEditor initial={null} meta={meta} scope={scope} onSave={addConfig} onCancel={() => setEditing(null)} /></div>}
    {canEdit && editingWidget && <WidgetEditor initial={editingWidget.config} meta={meta} scope={scope} onSave={saveConfig(editingWidget.id)} onCancel={() => setEditing(null)} />}

    {showAi && <div className="grid gap-4 lg:grid-cols-2"><InsightsPanel /><AskBox /></div>}

    <div ref={containerRef}>
      {widgets.length === 0 && <p className="rounded border border-dashed p-6 text-center text-sm text-slate-500">{canEdit ? "This dashboard is empty. Add a widget, or describe one to the AI builder." : "This dashboard is empty."}</p>}
      {mounted && widgets.length > 0 && <ReactGridLayout width={width} layout={layout} gridConfig={{ cols: 12, rowHeight: 40 }} compactor={verticalCompactor}
        dragConfig={{ enabled: canEdit, handle: ".drag-handle" }} resizeConfig={{ enabled: canEdit }}
        onLayoutChange={l => setLayout(l.map(x => ({ i: x.i, x: x.x, y: x.y, w: x.w, h: x.h })))}>
        {widgets.map(w => <div key={w.id} className="flex flex-col overflow-hidden rounded-lg border bg-white shadow-sm">
          <div className={`flex items-center gap-2 border-b px-3 py-1.5 ${canEdit ? "drag-handle cursor-move" : ""}`}>
            <span className="truncate text-sm font-medium">{w.config.title}</span>
            {canEdit && <span className="ml-auto flex gap-1 text-xs">
              <button type="button" className="text-brand" onClick={() => setEditing(w.id)}>Edit</button>
              <button type="button" className="text-red-600" onClick={() => { if (window.confirm("Remove this widget?")) run(() => removeWidgetAction(dashboard.id, w.id)); }}>Remove</button></span>}
          </div>
          <div className="min-h-0 flex-1 overflow-auto p-2"><WidgetBody config={w.config} data={w.data} /></div>
        </div>)}
      </ReactGridLayout>}
    </div>
  </div>;
}
