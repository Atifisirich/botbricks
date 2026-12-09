import Link from "next/link";
import { notFound } from "next/navigation";
import Tabs from "@/components/Tabs";
import { pool } from "@/lib/db";
import { requireTeamSession } from "@/lib/session";
import { agentLines, openRequests, SLOTS } from "@/lib/owner";
import { listTestNumbers, testUsage } from "@/lib/testing";
import { REQUEST_KINDS } from "@/lib/studio";
import { isUuid } from "@/lib/campaigns/common";
import { dateTimeIst, formatInr } from "@/lib/billing/format";
import { Banner } from "../../../agents/ui";
import { newAgentAction } from "../../actions";
import { AgentCard, Open } from "../../parts";
import { businessTabs } from "../business-tabs";

export const dynamic = "force-dynamic";
export const metadata = { title: "Business" };

export default async function BusinessPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; ok?: string; error?: string }> }) {
  const [{ id }, sp, s] = await Promise.all([params, searchParams, requireTeamSession()]);
  if (!isUuid(id)) notFound();
  const t = (await pool.query(`select t.name, t.status::text as status, t.created_at, w.balance_paise::float as wallet, c.name as category
    from tenants t left join wallets w on w.tenant_id=t.id left join business_categories c on c.id=t.category_id where t.id=$1`, [id])).rows[0];
  if (!t) notFound();
  const tab = ["agents", "tests", "people"].includes(sp.tab ?? "") ? sp.tab! : "overview";
  const [lines, requests, usage, numbers, members] = await Promise.all([
    agentLines(pool, id), openRequests(pool, id), testUsage(pool, id), listTestNumbers(pool, id),
    pool.query("select p.full_name, p.email, m.role from memberships m left join profiles p on p.user_id=m.user_id where m.tenant_id=$1 order by m.role, p.email", [id]).then(r => r.rows),
  ]);
  const base = `/studio/businesses/${id}`;
  return (
    <main className="page max-w-5xl space-y-5">
      <div>
        <Link href="/studio/businesses" className="text-sm text-brand">← Businesses</Link>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <h1 className="page-title">{t.name}</h1>
          <Open preview tenantId={id} to="/" label="View as business" />
        </div>
        <p className="page-sub">{[t.category, t.status !== "active" ? t.status : null, `joined ${dateTimeIst(t.created_at)}`].filter(Boolean).join(", ")}</p>
        <Banner msg={sp.ok} error={sp.error} />
      </div>
      <Tabs label="About this business" tabs={businessTabs(id, s.isPlatformAdmin)} current={tab === "overview" ? base : `${base}?tab=${tab}`} />

      {tab === "overview" && <>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[["Agent slots used", `${lines.length} of ${SLOTS}`], ["Live agents", lines.filter(a => a.liveAlready).length], ["Open requests", requests.length],
            ...(s.isPlatformAdmin ? [["Wallet", formatInr(t.wallet ?? 0)]] : [])].map(([k, v]) => (
            <div key={String(k)} className="rounded-2xl border border-slate-200 bg-white p-4"><dt className="text-xs text-slate-500">{k}</dt><dd className="mt-1 text-2xl font-semibold tabular-nums">{v}</dd></div>))}
        </dl>
        {requests.length > 0 && <section className="card">
          <h2 className="card-title">What they asked for</h2>
          <ul className="mt-2 divide-y divide-slate-100">{requests.map(r => (
            <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm">
              <div className="min-w-0 flex-1 basis-60"><p className="font-semibold">{REQUEST_KINDS[r.kind]}</p><p className="whitespace-pre-wrap text-slate-700">{r.goal}</p>
                <p className="mt-1 text-xs text-slate-500">{dateTimeIst(r.createdAt)}</p></div>
              {r.kind === "calls" && <form action={newAgentAction}><input type="hidden" name="requestId" value={r.id} /><button className="btn-secondary">{r.agentId ? "Open the agent" : "Build it"}</button></form>}
            </li>))}</ul>
        </section>}
        <div className="flex flex-wrap gap-2">
          <Open tenantId={id} to="/agents" label="Work inside this business" />
          <Link className="btn-secondary" href={`/studio/agents/new?business=${id}`}>New agent</Link>
        </div>
      </>}

      {tab === "agents" && <>
        <p className="text-sm text-slate-600">{lines.length} of {SLOTS} slots used.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          {lines.map(a => <AgentCard key={a.id} a={a} showBusiness={false} />)}
          {Array.from({ length: Math.max(0, SLOTS - lines.length) }, (_, i) => (
            <Link key={i} href={`/studio/agents/new?business=${id}`} className="grid min-h-24 place-items-center rounded-xl border border-dashed border-slate-300 text-sm font-semibold text-brand hover:bg-slate-50">Empty slot: add an agent</Link>))}
        </div>
      </>}

      {tab === "tests" && <>
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600"><tr>{["Agent", "Calls tried", "Answered", "Minutes", "By client", "By your team", "Free left", ...(s.isPlatformAdmin ? ["Cost to you"] : [])].map(h => <th key={h} className="p-3">{h}</th>)}</tr></thead>
            <tbody>
              {lines.map(a => {
                const u = usage.get(a.id);
                if (!u) return null;
                const tries = u.client.tries + u.team.tries, answered = u.client.answered + u.team.answered;
                return <tr key={a.id} className="border-t border-slate-100 tabular-nums">
                  <td className="p-3"><Open quiet tenantId={id} to={`/agents/${a.id}?tab=test`} label={a.name} /></td>
                  <td className="p-3">{tries}</td><td className="p-3">{answered}</td><td className="p-3">{Math.ceil((u.client.seconds + u.team.seconds) / 60)}</td>
                  <td className="p-3">{u.client.answered}</td><td className="p-3">{u.team.answered}</td><td className="p-3">{u.left} of {u.limit}</td>
                  {s.isPlatformAdmin && <td className="p-3">{formatInr(u.client.costPaise + u.team.costPaise)}</td>}
                </tr>;
              })}
              {lines.length === 0 && <tr><td colSpan={8} className="p-4 text-slate-500">No agents yet.</td></tr>}
            </tbody>
          </table>
        </div>
        <section className="card">
          <h2 className="card-title">Their test numbers</h2>
          {numbers.length === 0 ? <p className="mt-1 text-sm text-slate-600">None yet. The business adds them on the agent&apos;s page, or you can there.</p>
            : <ul className="mt-2 text-sm">{numbers.map(n => <li key={n.phone} className="py-0.5">{n.name}, <span className="tabular-nums">{n.phone}</span></li>)}</ul>}
        </section>
      </>}

      {tab === "people" && <section className="card">
        <h2 className="card-title">People with a sign-in</h2>
        <ul className="mt-2 divide-y divide-slate-100 text-sm">{members.map((m, i) => (
          <li key={i} className="flex flex-wrap justify-between gap-2 py-2"><span className="min-w-0 break-all">{m.full_name || m.email || "Unknown"}{m.full_name && m.email ? ` (${m.email})` : ""}</span>
            <span className="text-slate-500">{m.role === "tenant_admin" ? "Admin" : m.role === "agent_manager" ? "Manager" : "Viewer"}</span></li>))}</ul>
      </section>}
    </main>
  );
}
