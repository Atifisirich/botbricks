import Link from "next/link";
import { Empty, Flash, first, istDateTime, type SearchParams } from "@/lib/campaigns/ui";
import { branchCond } from "@/lib/auth/branch";
import { requireCtx } from "@/lib/campaigns/action";
import { listCampaigns } from "@/lib/campaigns/service";
import { OutcomePill } from "@/components/results/Answer";

export const dynamic = "force-dynamic";

/** Results home: the latest calls first (what people come here for), then results grouped by agent and by campaign. */
export default async function ResultsIndex({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  const bp: unknown[] = [ctx.tenantId];
  const bc = branchCond(ctx.branchIds, "a.branch_id", bp);
  const rp: unknown[] = [ctx.tenantId];
  const rc = branchCond(ctx.branchIds, "coalesce(v.branch_id, a.branch_id)", rp);
  const [agents, campaigns, recent] = await Promise.all([
    db.query(`select a.id, a.name, a.status, count(v.id)::int as calls, count(v.id) filter (where v.status='completed')::int as answered, max(v.created_at) as last_call
      from agents a join products p on p.id=a.product_id and p.slug='calling' left join conversations v on v.agent_id=a.id and v.tenant_id=a.tenant_id
        and not exists (select 1 from campaigns t where t.id=v.campaign_id and t.is_test)
      where a.tenant_id=$1 and ${bc} group by a.id order by max(v.created_at) desc nulls last, a.name`, bp).then(r => r.rows as { id: string; name: string; status: string; calls: number; answered: number; last_call: Date | null }[]),
    listCampaigns(db, ctx.tenantId, ctx.branchIds),
    db.query(`select v.id, v.status::text as status, v.outcome, v.sentiment, v.summary, coalesce(v.started_at, v.created_at) as at, ct.name, ct.phone, a.name as agent,
        coalesce(er.actioned,false) as actioned
      from conversations v join agents a on a.id=v.agent_id left join contacts ct on ct.id=v.contact_id and ct.tenant_id=v.tenant_id
      left join extracted_results er on er.conversation_id=v.id and er.tenant_id=v.tenant_id
      where v.tenant_id=$1 and v.channel='voice' and not exists (select 1 from campaigns t where t.id=v.campaign_id and t.is_test) and ${rc} order by v.created_at desc limit 8`, rp).then(r => r.rows as { id: string; status: string; outcome: string | null; sentiment: string | null; summary: string | null; at: Date; name: string | null; phone: string | null; agent: string; actioned: boolean }[]),
  ]);

  return (
    <main className="page">
      <h1 className="page-title">Results</h1>
      <p className="page-sub">What happened on your calls. Click any call to see what the person said.</p>
      <div className="mt-4"><Flash error={first(sp.error)} ok={first(sp.ok)} /></div>

      <section aria-labelledby="latest" className="mt-6">
        <h2 id="latest" className="mb-3 font-display text-xl font-semibold">Latest calls</h2>
        {recent.length === 0 ? <Empty title="No calls yet">Results appear here as soon as your first call finishes. <Link className="font-medium text-brand" href="/campaigns/on-demand">Call one number</Link> to try it.</Empty> : (
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
            {recent.map(c => (
              <li key={c.id} className="group relative flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3.5 transition-colors hover:bg-brand-50/50">
                <div className="min-w-0 flex-1">
                  <Link href={`/results/call/${c.id}`} className="font-semibold text-slate-900 after:absolute after:inset-0 after:content-[''] group-hover:text-brand">{c.name ?? "Inbound caller"}</Link>
                  <span className="ml-2 text-xs text-slate-500">{c.phone}</span>
                  <p className="mt-0.5 truncate text-sm text-slate-600">{c.summary ?? `${c.agent}`}</p>
                </div>
                <OutcomePill outcome={c.outcome} status={c.status} sentiment={c.sentiment == null ? null : Number(c.sentiment)} />
                <span className="w-36 text-right text-xs text-slate-500">{istDateTime(c.at).replace(" IST", "")}</span>
                <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4 text-slate-300 group-hover:text-brand" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 4l4 4-4 4" /></svg>
              </li>))}
          </ul>)}
      </section>

      <section aria-labelledby="ag" className="mt-10">
        <h2 id="ag" className="mb-1 font-display text-xl font-semibold">By agent</h2>
        <p className="mb-3 text-sm text-slate-500">Everyone each agent has called, one row per person, with their answers in columns.</p>
        {agents.length === 0 ? <Empty title="No agents yet" /> : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{agents.map(a => (
            <Link key={a.id} href={`/results/agent/${a.id}`} className="card card-hover block">
              <div className="flex items-start justify-between gap-2"><span className="font-semibold text-slate-900">{a.name}</span>{a.status !== "active" && <span className="badge-slate">{a.status}</span>}</div>
              <div className="mt-3 flex items-baseline gap-4">
                <div><div className="font-display text-2xl font-bold">{a.calls.toLocaleString("en-IN")}</div><div className="text-xs text-slate-500">calls</div></div>
                <div><div className="font-display text-2xl font-bold">{a.calls ? Math.round((a.answered / a.calls) * 100) : 0}%</div><div className="text-xs text-slate-500">picked up</div></div>
              </div>
              <p className="mt-3 text-xs text-slate-500">{a.last_call ? `Last call ${istDateTime(a.last_call).replace(" IST", "")}` : "No calls yet"}</p>
            </Link>))}</div>)}
      </section>

      <section aria-labelledby="cp" className="mt-10">
        <h2 id="cp" className="mb-3 font-display text-xl font-semibold">By campaign</h2>
        {campaigns.length === 0 ? <Empty title="No campaigns yet" /> : (
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
            {campaigns.map(c => {
              const goal = Math.max(c.total - c.skipped, 0), pct = goal ? Math.round((c.done / goal) * 100) : 0;
              return (
                <li key={c.id} className="group relative flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 hover:bg-brand-50/50">
                  <div className="min-w-0 flex-1">
                    <Link href={`/results/campaign/${c.id}`} className="font-semibold text-slate-900 after:absolute after:inset-0 after:content-[''] group-hover:text-brand">{c.name}</Link>
                    <div className="text-xs text-slate-500">{c.agent_name} · {c.status}</div></div>
                  <div className="w-40"><div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} /></div>
                    <div className="mt-1 text-xs text-slate-500">{c.done} of {goal} done</div></div>
                  <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4 text-slate-300 group-hover:text-brand" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 4l4 4-4 4" /></svg>
                </li>);
            })}
          </ul>)}
      </section>
    </main>
  );
}
