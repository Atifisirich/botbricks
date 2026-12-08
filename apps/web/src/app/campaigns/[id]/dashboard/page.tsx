import type { CSSProperties } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Shell, StatusBadge, btnGhost } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { getCampaign, getProgress } from "@/lib/campaigns/service";
import { campaignDashboard } from "@/lib/dashboards/campaign";
import { WidgetBody } from "../../../dashboards/WidgetView";
import AutoRefresh from "./AutoRefresh";

export const dynamic = "force-dynamic";
export const metadata = { title: "Campaign dashboard" };

export default async function CampaignDashboardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { ctx, db } = await requireCtx();
  const c = await getCampaign(db, ctx.tenantId, id, ctx.branchIds);
  if (!c) notFound();
  const [widgets, progress] = await Promise.all([campaignDashboard(db, ctx.tenantId, c, ctx.branchIds), getProgress(db, ctx.tenantId, id, ctx.branchIds)]);
  if (!progress) notFound();
  const live = progress.status === "running" || progress.dialing > 0;
  return (
    <Shell title={c.name} back={{ href: `/campaigns/${id}`, label: "Back to the campaign" }}
      subtitle={<><StatusBadge status={progress.status} /> <span className="ml-2">Only this campaign&apos;s calls · Agent {c.agent_name}{live ? " · updates every 20 seconds" : ""}</span></>}
      actions={<Link className={btnGhost} href={`/results/campaign/${id}`}>View results</Link>}>
      {live && <AutoRefresh seconds={20} />}
      <p className="mb-3 text-sm text-slate-600">{progress.total} contacts · {progress.callsPlaced} calls placed · {progress.answered} answered · {progress.pending + progress.retry} still to call</p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-12">
        {widgets.map(w => (
          <section key={w.id} aria-label={w.config.title} style={{ "--span": w.layout.w, height: w.layout.h * 44 } as CSSProperties}
            className={`flex min-w-0 flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-soft lg:[grid-column:span_var(--span)/span_var(--span)] ${w.config.type === "kpi" ? "col-span-1" : "col-span-2"}`}>
            <h2 className="px-4 pb-1 pt-3 text-sm font-semibold text-slate-700">{w.config.title}</h2>
            <div className="min-h-0 flex-1 overflow-auto px-4 pb-3"><WidgetBody config={w.config} data={w.data} /></div>
          </section>))}
      </div>
    </Shell>
  );
}
