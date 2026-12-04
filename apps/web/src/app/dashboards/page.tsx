import Link from "next/link";
import { pool } from "@/lib/db";
import { getSession } from "@/lib/session";
import { listDashboards, resolveHomeDashboardId } from "@/lib/dashboards/store";
import { createAgentDashboardAction, createCategoryDefaultAction, createDashboardAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function Dashboards() {
  const s = await getSession();
  const canEdit = s.role !== "viewer";
  const [list, homeId, agents] = await Promise.all([
    listDashboards(pool, s.tenantId, s.branchIds), resolveHomeDashboardId(pool, s.tenantId, s.role, s.branchIds),
    pool.query("select id, name from agents where tenant_id = $1 and status <> 'archived' and ($2::uuid[] is null or branch_id = any($2::uuid[])) order by name", [s.tenantId, s.branchIds.length ? s.branchIds : null]).then(r => r.rows as { id: string; name: string }[]),
  ]);
  const withDash = new Set(list.filter(d => d.agent_id).map(d => d.agent_id));
  return <main className="mx-auto max-w-6xl p-6">
    <Link href="/" className="text-sm text-brand">&larr; Home</Link>
    <div className="mt-2 flex flex-wrap items-center gap-3"><h1 className="text-2xl font-semibold">Dashboards</h1>
      {homeId && <Link href={`/dashboards/${homeId}`} className="rounded bg-brand px-3 py-1 text-sm text-white">Open my home dashboard</Link>}</div>

    {list.length === 0 && <p className="mt-6 rounded border border-dashed p-6 text-sm text-slate-600">No dashboards yet.{canEdit ? " Start from your business category's default below." : " Ask an admin to create one."}</p>}
    <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{list.map(d => <li key={d.id}>
      <Link href={`/dashboards/${d.id}`} className="block rounded-lg border bg-white p-4 shadow-sm hover:shadow">
        <div className="font-medium">{d.name}</div>
        <div className="mt-1 flex gap-2 text-xs">{d.is_home && <span className="rounded bg-green-100 px-2 py-0.5 text-green-800">Home</span>}
          {d.agent_id && <span className="rounded bg-blue-100 px-2 py-0.5 text-blue-800">Agent</span>}{d.shared && <span className="rounded bg-slate-200 px-2 py-0.5">Shared</span>}</div></Link></li>)}</ul>

    {canEdit && <section className="mt-8 grid gap-6 md:grid-cols-2">
      <div className="space-y-3 rounded-lg border bg-white p-4">
        <h2 className="font-medium">New dashboard</h2>
        <form action={createDashboardAction} className="flex gap-2">
          <input name="name" required maxLength={120} placeholder="e.g. Fee collection - Manneguda branch" className="w-full rounded border px-2 py-1 text-sm" />
          <select name="agentId" className="rounded border px-1 text-sm"><option value="">Whole business</option>{agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
          <button className="rounded bg-brand px-3 py-1 text-sm text-white">Create</button></form>
        <form action={createCategoryDefaultAction}><button className="rounded border px-3 py-1 text-sm">Create from my business category default</button></form>
      </div>
      {agents.some(a => !withDash.has(a.id)) && <div className="space-y-3 rounded-lg border bg-white p-4">
        <h2 className="font-medium">Per-agent dashboards</h2>
        <ul className="space-y-2 text-sm">{agents.filter(a => !withDash.has(a.id)).map(a => <li key={a.id} className="flex items-center gap-2"><span className="flex-1">{a.name}</span>
          <form action={createAgentDashboardAction}><input type="hidden" name="agentId" value={a.id} /><button className="rounded border px-2 py-0.5">Starter</button></form>
          <form action={createAgentDashboardAction}><input type="hidden" name="agentId" value={a.id} /><input type="hidden" name="ai" value="1" /><button className="rounded border px-2 py-0.5">AI starter</button></form></li>)}</ul>
      </div>}
    </section>}
  </main>;
}
