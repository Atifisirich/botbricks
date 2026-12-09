import Link from "next/link";
import { notFound } from "next/navigation";
import { pool } from "@/lib/db";
import { getSession } from "@/lib/session";
import { getDashboard, listBranches, listSavedViews, validBranch } from "@/lib/dashboards/store";
import { loadEditorMeta } from "@/lib/dashboards/meta";
import { loadWidgetData } from "@/lib/dashboards/service";
import DashboardClient from "../DashboardClient";
import ScheduledReports from "./ScheduledReports";

export const dynamic = "force-dynamic";

export default async function DashboardPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ branch?: string; ok?: string; error?: string }> }) {
  const [{ id }, sp, s] = await Promise.all([params, searchParams, getSession()]);
  const found = await getDashboard(pool, s.tenantId, id, s.branchIds);
  if (!found) notFound();
  const { dashboard, widgets } = found;
  const branchId = (await validBranch(pool, s.tenantId, sp.branch, s.branchIds)) ?? dashboard.branch_id ?? undefined;
  const [data, meta, branches, views] = await Promise.all([
    loadWidgetData(pool, s.tenantId, widgets, { agentId: dashboard.agent_id ?? undefined, branchId }, s.branchIds),
    loadEditorMeta(pool, s.tenantId, dashboard.agent_id, s.branchIds),
    listBranches(pool, s.tenantId, s.branchIds),
    listSavedViews(pool, s.tenantId, id),
  ]);
  return <main className="mx-auto max-w-7xl p-6">
    <Link href="/dashboards" className="text-sm text-brand">&larr; All dashboards</Link>
    <div className="mt-2"><DashboardClient
      dashboard={{ id: dashboard.id, name: dashboard.name, agentId: dashboard.agent_id, branchId: dashboard.branch_id, shared: dashboard.shared, shareToken: s.role === "viewer" ? null : dashboard.share_token, isHome: dashboard.is_home }}
      widgets={widgets.map(w => ({ id: w.id, config: w.config, layout: { x: w.layout.x, y: w.layout.y, w: w.layout.w, h: w.layout.h }, data: data[w.id] ?? { error: "No data" } }))}
      canEdit={s.role !== "viewer" && s.isTeam} meta={meta} branches={branches} branchId={branchId}
      views={views.map(v => ({ id: v.id, name: v.name, branchId: v.state.branchId ?? null }))} showAi={dashboard.agent_id === null} /></div>
    <ScheduledReports tenantId={s.tenantId} dashboardId={dashboard.id} canEdit={s.role !== "viewer"} flash={{ ok: typeof sp.ok === "string" ? sp.ok : undefined, error: typeof sp.error === "string" ? sp.error : undefined }} />
  </main>;
}
