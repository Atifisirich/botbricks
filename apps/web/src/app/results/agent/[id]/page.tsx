import { notFound } from "next/navigation";
import { Shell, first, type SearchParams } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { isUuid } from "@/lib/campaigns/common";
import { resolveScope } from "@/lib/results/queries";
import ResultsView from "../../_components/ResultsView";

export const dynamic = "force-dynamic";

export default async function AgentResults({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params; const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  if (!isUuid(id) || !(await resolveScope(db, ctx.tenantId, { agentId: id }, ctx.branchIds))) notFound();
  const sc = (await resolveScope(db, ctx.tenantId, { agentId: id }, ctx.branchIds))!;
  const exportsEnabled = (await db.query("select exports_enabled from tenants where id=$1", [ctx.tenantId])).rows[0]?.exports_enabled === true;
  return (
    <Shell title={`${sc.title} – results`} back={{ href: "/results", label: "All results" }} flash={{ error: first(sp.error), ok: first(sp.ok) }}>
      <ResultsView db={db} tenantId={ctx.tenantId} scope={{ agentId: id }} branchIds={ctx.branchIds} base={`/results/agent/${id}`} sp={sp} exportsEnabled={exportsEnabled} />
    </Shell>
  );
}
