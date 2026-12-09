import Link from "next/link";
import { pool } from "@/lib/db";
import { getSession } from "@/lib/session";
import { listDashboards, resolveHomeDashboardId } from "@/lib/dashboards/store";
import { createAgentDashboardAction, createCategoryDefaultAction, createDashboardAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Dashboards" };

export default async function Dashboards() {
  const s = await getSession();
  const canEdit = s.role !== "viewer" && s.isTeam;
  const [list, homeId, agents, campaigns] = await Promise.all([
    listDashboards(pool, s.tenantId, s.branchIds), resolveHomeDashboardId(pool, s.tenantId, s.role, s.branchIds),
    pool.query("select id, name from agents where tenant_id = $1 and status <> 'archived' and ($2::uuid[] is null or branch_id = any($2::uuid[])) order by name", [s.tenantId, s.branchIds.length ? s.branchIds : null]).then(r => r.rows as { id: string; name: string }[]),
    // Single test and on-demand calls are not listed: they are not campaigns anyone follows.
    pool.query(`select c.id, c.name, c.status from campaigns c join agents a on a.id = c.agent_id join contact_lists l on l.id = c.list_id
      where c.tenant_id = $1 and l.name <> 'On-demand calls' and ($2::uuid[] is null or coalesce(c.branch_id, a.branch_id) = any($2::uuid[]))
      order by c.created_at desc limit 30`, [s.tenantId, s.branchIds.length ? s.branchIds : null]).then(r => r.rows as { id: string; name: string; status: string }[]),
  ]);
  const withDash = new Set(list.filter(d => d.agent_id).map(d => d.agent_id));
  const missing = agents.filter(a => !withDash.has(a.id));

  return <main className="page space-y-8">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <p className="eyebrow">Insights</p>
        <h1 className="page-title mt-1">Dashboards</h1>
        <p className="page-sub max-w-2xl">Charts and numbers built from your calls: who picked up, what they said, and what to do next.</p>
      </div>
      {homeId && <Link href={`/dashboards/${homeId}`} className="btn-primary btn-lg">Open my home dashboard</Link>}
    </header>

    {canEdit && <section aria-labelledby="create" className="grid gap-4 md:grid-cols-3">
      <h2 id="create" className="sr-only">Create a dashboard</h2>
      <form action={createCategoryDefaultAction} className="card card-hover flex flex-col">
        <span aria-hidden="true" className="grid h-11 w-11 place-items-center rounded-xl bg-brand-50 text-xl text-brand">★</span>
        <p className="mt-4 font-display text-lg font-semibold">Ready-made for your business</p>
        <p className="mt-1 flex-1 text-sm text-slate-600">We set up the charts most businesses like yours watch. The quickest way to start.</p>
        <button className="btn-primary mt-4 self-start">Create it for me</button>
      </form>
      <form action={createDashboardAction} className="card card-hover flex flex-col md:col-span-2">
        <span aria-hidden="true" className="grid h-11 w-11 place-items-center rounded-xl bg-coral-50 text-xl text-coral-600">＋</span>
        <p className="mt-4 font-display text-lg font-semibold">Start from a blank dashboard</p>
        <p className="mt-1 text-sm text-slate-600">Name it, choose what it covers, then add charts one by one (or ask the AI to add them for you).</p>
        <div className="mt-4 flex flex-col gap-3 sm:flex-row">
          <label className="flex-1"><span className="sr-only">Dashboard name</span>
            <input name="name" required maxLength={120} placeholder="Fee collection, Manneguda branch" className="input" /></label>
          <label><span className="sr-only">Covers</span>
            <select name="agentId" className="input sm:w-56"><option value="">Whole business</option>{agents.map(a => <option key={a.id} value={a.id}>Agent: {a.name}</option>)}</select></label>
          <button className="btn-secondary">Create</button>
        </div>
      </form>
    </section>}

    {campaigns.length > 0 && <section aria-labelledby="per-campaign" className="card">
      <h2 id="per-campaign" className="card-title">Campaign dashboards</h2>
      <p className="mt-1 text-sm text-slate-600">Each campaign has its own, showing only that campaign&apos;s calls.</p>
      <ul className="mt-4 divide-y divide-slate-100">{campaigns.map(c => <li key={c.id} className="flex flex-wrap items-center gap-2 py-3">
        <span className="flex-1 font-medium">{c.name}</span><span className="badge-slate">{c.status}</span>
        <Link href={`/campaigns/${c.id}/dashboard`} className="btn-secondary">Open dashboard</Link></li>)}</ul>
    </section>}

    <section aria-labelledby="yours">
      <h2 id="yours" className="card-title mb-4">Your dashboards</h2>
      {list.length === 0
        ? <div className="empty"><p className="font-display text-lg font-semibold">No dashboard yet</p><p className="mt-1 text-sm text-slate-600">{canEdit ? "Use \"Create it for me\" above and we'll fill it with the right charts." : <>Our team builds these for you. <Link href="/agents/request?kind=dashboard" className="text-brand underline">Ask for a dashboard</Link>.</>}</p></div>
        : <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{list.map(d => <li key={d.id}>
          <Link href={`/dashboards/${d.id}`} className="card card-hover group block h-full">
            <div aria-hidden="true" className="mb-4 flex h-16 items-end gap-1.5 rounded-xl bg-slate-50 p-3">
              {[40, 65, 50, 85, 60, 95, 75].map((h, i) => <span key={i} className={`flex-1 rounded-sm ${i === 5 ? "bg-coral" : "bg-brand-200 group-hover:bg-brand-300"}`} style={{ height: `${h}%` }} />)}
            </div>
            <div className="font-display text-base font-semibold text-slate-900 group-hover:text-brand">{d.name}</div>
            <div className="mt-2 flex flex-wrap gap-2">{d.is_home && <span className="badge-green">Home</span>}{d.agent_id && <span className="badge-brand">Agent</span>}{d.shared && <span className="badge-slate">Shared</span>}</div>
          </Link></li>)}</ul>}
    </section>

    {canEdit && missing.length > 0 && <section aria-labelledby="per-agent" className="card">
      <h2 id="per-agent" className="card-title">One dashboard per agent</h2>
      <p className="mt-1 text-sm text-slate-600">These agents don&apos;t have their own dashboard yet. &quot;Starter&quot; adds the standard charts; &quot;AI starter&quot; picks charts from what the agent actually collects.</p>
      <ul className="mt-4 divide-y divide-slate-100">{missing.map(a => <li key={a.id} className="flex flex-wrap items-center gap-2 py-3">
        <span className="flex-1 font-medium">{a.name}</span>
        <form action={createAgentDashboardAction}><input type="hidden" name="agentId" value={a.id} /><button className="btn-secondary">Starter</button></form>
        <form action={createAgentDashboardAction}><input type="hidden" name="agentId" value={a.id} /><input type="hidden" name="ai" value="1" /><button className="btn-primary">AI starter</button></form></li>)}</ul>
    </section>}
  </main>;
}
