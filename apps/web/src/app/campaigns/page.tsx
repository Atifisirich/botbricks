import Link from "next/link";
import { Shell, Empty, StatusBadge, btn, btnGhost, first, istDateTime, type SearchParams } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { listCampaigns } from "@/lib/campaigns/service";

export const dynamic = "force-dynamic";

export default async function CampaignsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  const rows = await listCampaigns(db, ctx.tenantId, ctx.branchIds);
  const canWrite = ctx.role !== "viewer";
  return (
    <Shell title="Campaigns" subtitle="Bulk calling: pick an agent and a list, set the schedule, then start." flash={{ error: first(sp.error), ok: first(sp.ok) }}
      actions={<>
        <Link href="/campaigns/inbound" className={btnGhost}>Inbound numbers</Link>
        {canWrite && <Link href="/campaigns/on-demand" className={btnGhost}>Call one number</Link>}
        {canWrite && <Link href="/campaigns/new" className={btn}>New campaign</Link>}
      </>}>
      {rows.length === 0 ? <Empty title="No campaigns yet">Create one to start calling a list.{canWrite && <> <Link className="text-brand underline" href="/campaigns/new">New campaign</Link></>}</Empty> : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600"><tr><th className="p-3">Campaign</th><th className="p-3">Status</th><th className="p-3">Agent</th><th className="p-3">List</th><th className="p-3">Progress</th><th className="p-3">Created</th></tr></thead>
            <tbody>{rows.map(c => {
              const callable = c.total - c.skipped;
              return (
                <tr key={c.id} className="border-t border-slate-100">
                  <td className="p-3"><Link className="font-medium text-brand" href={`/campaigns/${c.id}`}>{c.name}</Link></td>
                  <td className="p-3"><StatusBadge status={c.status} /></td>
                  <td className="p-3">{c.agent_name}</td><td className="p-3">{c.list_name}</td>
                  <td className="p-3 whitespace-nowrap">{c.done} / {callable} done{c.skipped ? <span className="text-slate-500"> · {c.skipped} skipped</span> : null}</td>
                  <td className="p-3 whitespace-nowrap text-slate-600">{istDateTime(c.created_at)}</td>
                </tr>);
            })}</tbody>
          </table>
        </div>)}
    </Shell>
  );
}
