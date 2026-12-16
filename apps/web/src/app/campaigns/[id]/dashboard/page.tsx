import type { CSSProperties } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Shell, StatusBadge } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { getCampaign, getProgress } from "@/lib/campaigns/service";
import { applyFilter, loadPeople, readFilter, view } from "@/lib/dashboards/buckets";
import { campaignDashboard } from "@/lib/dashboards/campaign";
import { WidgetBody } from "../../../dashboards/WidgetView";
import AutoRefresh from "./AutoRefresh";
import { CallsMade } from "./CallsMade";
import { loadCallStats } from "@/lib/dashboards/call-stats";
import { AnswerCharts, AnsweredSplit, Breakdown, CutEarlyReasons, ListsBoard, PeopleList, WhereTheyWent } from "./People";
import AiPanel from "@/app/agents/[id]/ai-panel";
import { Guide, listNote, Splits, Summary } from "./Summary";

export const dynamic = "force-dynamic";
// The AI box here can take a while on a big change.
export const maxDuration = 300;
export const metadata = { title: "Campaign dashboard" };

const NOT_PICKED_UP = new Set(["new", "waiting", "unreached", "voicemail"]);

export default async function CampaignDashboardPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { ctx, db } = await requireCtx();
  const c = await getCampaign(db, ctx.tenantId, id, ctx.branchIds);
  if (!c) notFound();
  const [{ people, buckets, facets, outcomes, charts, goal, board, rules }, widgets, progress, tenant, callStats] = await Promise.all([
    loadPeople(db, ctx.tenantId, c, ctx.branchIds),
    campaignDashboard(db, ctx.tenantId, c, ctx.branchIds),
    getProgress(db, ctx.tenantId, id, ctx.branchIds),
    db.query("select exports_enabled from tenants where id=$1", [ctx.tenantId]),
    loadCallStats(db, ctx.tenantId, [c.id], ctx.branchIds),
  ]);
  if (!progress) notFound();
  const live = progress.status === "running" || progress.dialing > 0;
  const base = `/campaigns/${id}/dashboard`;
  const filter = readFilter(sp);
  // Bucket counts follow the search and sheet filters, so choosing one branch shows that branch's numbers.
  const matching = applyFilter(people, filter);
  const counted = buckets.map(b => ({ ...b, count: matching.filter(p => p.bucket === b.key).length }));
  const custom = board.kind !== "feedback" && (board.splits.length > 0 || !!board.yes);
  const branch = facets.find(f => /branch|campus|centre|center|location/i.test(f.key));
  // A school reads its results class by class.
  const klass = facets.find(f => /^(stage|class|grade|standard)$/i.test(f.key));
  const chosen = counted.find(b => b.key === filter.bucket);
  const pickedUp = matching.filter(p => p.calls > 0 && !NOT_PICKED_UP.has(p.bucket)).length;
  return (
    <Shell bare title={c.name} back={{ href: `/campaigns/${id}`, label: "Back to the campaign" }} flash={{ error: typeof sp.error === "string" ? sp.error : undefined, ok: typeof sp.ok === "string" ? sp.ok : undefined }}
      subtitle={<><StatusBadge status={progress.status} /> <span className="ml-2">{matching.length === people.length ? `${people.length} people` : `${matching.length} of ${people.length} people`}, {pickedUp} picked up{live ? ". Updates every 20 seconds." : "."}</span></>}>
      {live && <AutoRefresh seconds={20} />}
      <p className="mb-3"><Link href={`/campaigns/${id}/report`} className="inline-flex items-center rounded-md border border-brand px-3 py-1.5 text-sm font-medium text-brand hover:bg-brand/5">Report for management (print or save as PDF)</Link></p>
      {goal && <p className="mb-3 text-sm text-slate-700"><span className="font-semibold">Goal:</span> {goal}</p>}
      {ctx.team && ctx.role !== "viewer" && !ctx.readOnly && (
        <details className="mb-4">
          <summary className="cursor-pointer text-sm font-semibold text-brand">Change this dashboard with AI</summary>
          <div className="mt-2 max-w-2xl"><AiPanel agentId={c.agent_id} isLive isNew={false} tested={false} focus={false} place="dashboard" /></div>
        </details>)}
      <Summary board={board} people={matching} />
      <CallsMade s={callStats} />
      <WhereTheyWent base={base} filter={filter} buckets={counted} people={matching} />
      <AnsweredSplit base={base} filter={filter} buckets={counted} people={matching} />
      <CutEarlyReasons base={base} filter={filter} people={matching} />
      <ListsBoard base={base} filter={filter} buckets={counted} people={matching} board={board} rules={rules} />
      {klass && <Breakdown base={base} filter={filter} facet={klass} buckets={buckets} people={people} open />}
      <PeopleList base={base} campaignId={id} board={board} filter={filter} buckets={counted} facets={facets} outcomes={outcomes} people={view(matching, buckets, filter)} page={Number(sp.page) || 1}
        canWrite={ctx.role !== "viewer" && !ctx.readOnly} canExport={!!tenant.rows[0]?.exports_enabled} todoNote={chosen ? listNote(board, rules, chosen).todo : undefined} agentName={c.agent_name} />
      {custom ? <Splits board={board} people={matching} /> : <AnswerCharts base={base} filter={filter} charts={charts} people={matching} />}
      <p className="mb-3 text-sm text-slate-600">{progress.callsPlaced} calls made by {c.agent_name}. <Link className="text-brand" href={ctx.team ? `/agents/${c.agent_id}#results` : "/agents/request?kind=change"}>{ctx.team ? "Change the rules for results" : "Ask to change how results are sorted"}</Link></p>
      <Guide board={board} rules={rules} buckets={counted} />
      {branch && <Breakdown base={base} filter={filter} facet={branch} buckets={buckets} people={people} />}
      {!custom && <details className="mb-4">
        <summary className="cursor-pointer text-sm font-semibold text-slate-700">Charts for the whole campaign</summary>
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-12">
          {widgets.map(w => (
            <section key={w.id} aria-label={w.config.title} style={{ "--span": w.layout.w, height: w.layout.h * 44 } as CSSProperties}
              className={`flex min-w-0 flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-soft lg:[grid-column:span_var(--span)/span_var(--span)] ${w.config.type === "kpi" ? "col-span-1" : "col-span-2"}`}>
              <h2 className="px-4 pb-1 pt-3 text-sm font-semibold text-slate-700">{w.config.title}</h2>
              <div className="min-h-0 flex-1 overflow-auto px-4 pb-3"><WidgetBody config={w.config} data={w.data} /></div>
            </section>))}
        </div>
      </details>}
    </Shell>
  );
}
