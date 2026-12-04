import Link from "next/link";
import { Shell, Empty, StatusBadge, first, istDateTime, type SearchParams } from "@/lib/campaigns/ui";
import { branchCond } from "@/lib/auth/branch";
import { requireCtx } from "@/lib/campaigns/action";
import { listCampaigns } from "@/lib/campaigns/service";

export const dynamic = "force-dynamic";

export default async function ResultsIndex({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  const bp: unknown[] = [ctx.tenantId];
  const bc = branchCond(ctx.branchIds, "a.branch_id", bp);
  const [agents, campaigns] = await Promise.all([
    db.query(`select a.id, a.name, a.status, count(v.id)::int as calls, max(v.created_at) as last_call
      from agents a join products p on p.id=a.product_id and p.slug='calling' left join conversations v on v.agent_id=a.id and v.tenant_id=a.tenant_id
      where a.tenant_id=$1 and ${bc} group by a.id order by a.name`, bp).then(r => r.rows as { id: string; name: string; status: string; calls: number; last_call: Date | null }[]),
    listCampaigns(db, ctx.tenantId, ctx.branchIds)]);
  return (
    <Shell title="Results" subtitle="What your agents learned on their calls: one row per contact, one column per question." flash={{ error: first(sp.error), ok: first(sp.ok) }}>
      <section aria-labelledby="ag" className="mb-8">
        <h2 id="ag" className="mb-2 text-lg font-medium">By agent</h2>
        {agents.length === 0 ? <Empty title="No agents yet" /> : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{agents.map(a => (
            <Link key={a.id} href={`/results/agent/${a.id}`} className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm hover:shadow">
              <div className="flex items-center justify-between"><span className="font-medium">{a.name}</span><StatusBadge status={a.status} /></div>
              <p className="mt-1 text-sm text-slate-600">{a.calls.toLocaleString("en-IN")} calls{a.last_call ? ` · last ${istDateTime(a.last_call)}` : ""}</p>
            </Link>))}</div>)}
      </section>
      <section aria-labelledby="cp">
        <h2 id="cp" className="mb-2 text-lg font-medium">By campaign</h2>
        {campaigns.length === 0 ? <Empty title="No campaigns yet" /> : (
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white"><table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600"><tr><th className="p-3">Campaign</th><th className="p-3">Status</th><th className="p-3">Agent</th><th className="p-3">Finished</th></tr></thead>
            <tbody>{campaigns.map(c => <tr key={c.id} className="border-t border-slate-100"><td className="p-3"><Link className="font-medium text-brand" href={`/results/campaign/${c.id}`}>{c.name}</Link></td><td className="p-3"><StatusBadge status={c.status} /></td><td className="p-3">{c.agent_name}</td><td className="p-3">{c.done} / {c.total - c.skipped}</td></tr>)}</tbody>
          </table></div>)}
      </section>
    </Shell>
  );
}
