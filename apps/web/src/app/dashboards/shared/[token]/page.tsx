import Link from "next/link";
import { notFound } from "next/navigation";
import { pool } from "@/lib/db";
import { getSession } from "@/lib/session";
import { getSharedDashboard } from "@/lib/dashboards/store";
import { loadWidgetData } from "@/lib/dashboards/service";
import { WidgetBody } from "../../WidgetView";

export const dynamic = "force-dynamic";

/** Read-only share link. It only resolves for signed-in members of the owning tenant (tenant id comes from the session). */
export default async function SharedDashboard({ params }: { params: Promise<{ token: string }> }) {
  const [{ token }, s] = await Promise.all([params, getSession()]);
  const found = await getSharedDashboard(pool, s.tenantId, token, s.branchIds);
  if (!found) notFound();
  const data = await loadWidgetData(pool, s.tenantId, found.widgets, { agentId: found.dashboard.agent_id ?? undefined, branchId: found.dashboard.branch_id ?? undefined }, s.branchIds);
  return <main className="mx-auto max-w-7xl p-6">
    <Link href="/dashboards" className="text-sm text-brand">&larr; Dashboards</Link>
    <h1 className="mt-2 text-2xl font-semibold">{found.dashboard.name} <span className="rounded bg-slate-200 px-2 py-0.5 align-middle text-xs font-normal">Shared, read-only</span></h1>
    <div className="mt-4 grid grid-cols-12 gap-3">{found.widgets.map(w => <section key={w.id} style={{ gridColumn: `span ${w.layout.w} / span ${w.layout.w}`, minHeight: w.layout.h * 44 }} className="flex flex-col rounded-lg border bg-white shadow-sm">
      <h2 className="border-b px-3 py-1.5 text-sm font-medium">{w.config.title}</h2>
      <div className="min-h-0 flex-1 p-2"><WidgetBody config={w.config} data={data[w.id] ?? { error: "No data" }} /></div></section>)}</div>
  </main>;
}
