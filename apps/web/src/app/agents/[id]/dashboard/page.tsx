import Link from "next/link";
import { notFound } from "next/navigation";
import { pool } from "@/lib/db";
import { getSession } from "@/lib/session";
import { getAgent } from "@/lib/agents/store";
import { loadPeople } from "@/lib/dashboards/buckets";
import { dateTimeIst } from "@/lib/billing/format";
import { Guide, Summary } from "@/app/campaigns/[id]/dashboard/Summary";

export const dynamic = "force-dynamic";
export const metadata = { title: "Agent dashboard" };

/** One place for an agent: its numbers across every real campaign, and a link into each campaign's own dashboard. */
export default async function AgentDashboard({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, s] = await Promise.all([params, getSession()]);
  const agent = await getAgent(s.tenantId, id, s.branchIds);
  if (!agent) notFound();
  const campaigns = (await pool.query(
    `select c.id, c.name, c.status, c.created_at, count(cc.id)::int as total, count(cc.id) filter (where cc.status='done')::int as done
     from campaigns c left join campaign_contacts cc on cc.campaign_id=c.id
     where c.tenant_id=$1 and c.agent_id=$2 and not c.is_test group by c.id order by c.created_at desc limit 200`, [s.tenantId, agent.id])).rows as
    { id: string; name: string; status: string; created_at: Date; total: number; done: number }[];
  const ids = campaigns.map(c => c.id);
  const data = ids.length ? await loadPeople(pool, s.tenantId, { id: ids[0]!, ids, agent_id: agent.id }, s.branchIds) : null;
  const counted = data?.buckets.map(b => ({ ...b, count: data.people.filter(p => p.bucket === b.key).length })) ?? [];
  return (
    <main className="page max-w-4xl">
      <Link href={`/agents/${agent.id}`} className="text-sm text-brand">← {agent.name}</Link>
      <h1 className="page-title mt-2">{agent.name}: dashboard</h1>
      <p className="mb-4 mt-1 text-sm text-slate-600">All real calls made by this agent, across every campaign. Each campaign below opens its own dashboard, where staff can tick off follow-ups. Test calls are not counted; see the test dashboard for those.</p>
      {data && (data.board.goal || data.goal) && <p className="mb-3 text-sm text-slate-700"><span className="font-semibold">Goal:</span> {data.board.goal || data.goal}</p>}
      {data && data.people.length > 0 && <>
        <Summary board={data.board} people={data.people} />
        <section aria-label="Lists" className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {counted.filter(b => b.count > 0).map(b => (
            <div key={b.key} className="rounded-xl border border-slate-200 bg-white p-3">
              <p className="text-2xl font-semibold tabular-nums">{b.count}</p>
              <p className="text-sm text-slate-600">{b.label}</p>
            </div>))}
        </section>
        <Guide board={data.board} rules={data.rules} buckets={counted} />
      </>}
      <h2 className="mb-2 mt-6 text-lg font-semibold">Campaigns</h2>
      {campaigns.length === 0 ? <p className="text-sm text-slate-600">No real campaign has used this agent yet. Once one starts, its dashboard is listed here.</p> : (
        <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
          {campaigns.map(c => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
              <span><b>{c.name}</b> <span className="text-slate-500">{c.status}, {c.done} of {c.total} called, started {dateTimeIst(c.created_at)}</span></span>
              <Link href={`/campaigns/${c.id}/dashboard`} className="font-medium text-brand hover:underline">Open dashboard</Link>
            </li>))}
        </ul>)}
      <p className="mt-4 text-sm"><Link className="text-brand" href={`/agents/${agent.id}/test-dashboard`}>Test dashboard</Link></p>
    </main>
  );
}
