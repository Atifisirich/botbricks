import Link from "next/link";
import { notFound } from "next/navigation";
import { pool } from "@/lib/db";
import { getSession } from "@/lib/session";
import { getAgent } from "@/lib/agents/store";
import { loadPeople } from "@/lib/dashboards/buckets";
import { inTest } from "@/lib/testing";
import { dateTimeIst } from "@/lib/billing/format";
import { Guide, Splits, Summary } from "@/app/campaigns/[id]/dashboard/Summary";

export const dynamic = "force-dynamic";
export const metadata = { title: "Test dashboard" };

/** The dashboard as it will look when live, filled only with test calls. */
export default async function TestDashboard({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, s] = await Promise.all([params, getSession()]);
  const agent = await getAgent(s.tenantId, id, s.branchIds);
  if (!agent || (!s.isTeam && !(await inTest(pool, s.tenantId, agent.id)))) notFound();
  const ids = (await pool.query("select id from campaigns where tenant_id=$1 and agent_id=$2 and is_test order by created_at desc limit 200", [s.tenantId, agent.id])).rows.map(r => r.id as string);
  const { people, buckets, board, rules, goal } = await loadPeople(pool, s.tenantId, { id: ids[0] ?? agent.id, ids, agent_id: agent.id }, s.branchIds, { draft: true });
  const shown = people.filter(p => p.calls > 0).sort((a, b) => (b.lastCallAt?.getTime() ?? 0) - (a.lastCallAt?.getTime() ?? 0));
  const label = new Map(buckets.map(b => [b.key, b.label]));
  const rowKeys = board.row.length ? new Set(board.row) : null;
  return (
    <main className="page max-w-4xl">
      <Link href={`/agents/${agent.id}`} className="text-sm text-brand">← {agent.name}</Link>
      <h1 className="page-title mt-2">Test dashboard</h1>
      <p className="mb-4 mt-1 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">Only test calls are here. They never mix with your real results. Your live dashboard will look like this.</p>
      {(board.goal || goal) && <p className="mb-3 text-sm text-slate-700"><span className="font-semibold">Goal:</span> {board.goal || goal}</p>}
      <Summary board={board} people={people} />
      <Splits board={board} people={people} />
      <section aria-label="Lists" className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {buckets.filter(b => b.group === "act" || b.count > 0).map(b => (
          <div key={b.key} className="rounded-xl border border-slate-200 bg-white p-3">
            <p className="text-2xl font-semibold tabular-nums">{people.filter(p => p.calls > 0 && p.bucket === b.key).length}</p>
            <p className="text-sm text-slate-600">{b.label}</p>
          </div>))}
      </section>
      <Guide board={board} rules={rules} buckets={buckets} />
      {board.marks.length > 0 && <p className="mb-3 text-sm text-slate-600">On the live dashboard your staff can tick: {board.marks.join(", ")}.</p>}
      {shown.length === 0 ? <p className="text-sm text-slate-600">No test calls yet. Make one and it appears here in the list it belongs to.</p> : (
        <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
          {shown.map(p => (
            <li key={p.ccId} className="p-4 text-sm">
              <p className="flex flex-wrap items-center justify-between gap-2"><b>{p.name}</b><span className="badge-slate">{label.get(p.bucket) ?? "Calling"}</span></p>
              {p.said && <p className="mt-1 text-slate-700">Said: &quot;{p.said}&quot;</p>}
              <p className="mt-1 text-slate-600">{p.answers.filter(a => !rowKeys || Object.keys(p.values).some(k => rowKeys.has(k) && p.values[k] === a.value)).map(a => `${a.label}: ${a.value}`).join(", ")}</p>
              <p className="mt-1 flex flex-wrap justify-between gap-2 text-xs text-slate-500">{p.lastCallAt ? dateTimeIst(p.lastCallAt) : ""}
                {p.callId && <Link href={`/results/call/${p.callId}`} className="font-medium text-brand hover:underline">Listen and read</Link>}</p>
            </li>))}
        </ul>)}
    </main>
  );
}
