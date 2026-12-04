import Link from "next/link";
import { notFound } from "next/navigation";
import { Shell, btnGhost, first, type SearchParams } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { isUuid } from "@/lib/campaigns/common";
import { resolveScope } from "@/lib/results/queries";
import ResultsView from "../../_components/ResultsView";

export const dynamic = "force-dynamic";

export default async function CampaignResults({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params; const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  const sc = isUuid(id) ? await resolveScope(db, ctx.tenantId, { campaignId: id }, ctx.branchIds) : null;
  if (!sc) notFound();
  const exportsEnabled = (await db.query("select exports_enabled from tenants where id=$1", [ctx.tenantId])).rows[0]?.exports_enabled === true;
  return (
    <Shell title={`${sc.title} – results`} back={{ href: "/results", label: "All results" }} flash={{ error: first(sp.error), ok: first(sp.ok) }}
      actions={<Link className={btnGhost} href={`/campaigns/${id}`}>Campaign progress</Link>}>
      <ResultsView db={db} tenantId={ctx.tenantId} scope={{ campaignId: id }} branchIds={ctx.branchIds} base={`/results/campaign/${id}`} sp={sp} exportsEnabled={exportsEnabled} />
    </Shell>
  );
}
