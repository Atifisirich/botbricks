import Link from "next/link";
import { redirect, unstable_rethrow } from "next/navigation";
import { BRAND } from "@botbricks/config";
import { pool } from "@/lib/db";
import { listBills, type Bill } from "@botbricks/billing";
import { getOptionalUser, getSession, type Session } from "@/lib/session";
import Landing, { type PublicPack, type PublicProduct } from "@/components/marketing/Landing";
import { loadHome, type HomeData } from "@/lib/home";
import { listAgentCards, type AgentCard } from "@/lib/agent-cards";
import { waitingForBusiness, type Waiting } from "@/lib/studio";
import { dateTimeIst, formatInr } from "@/lib/billing/format";

export const dynamic = "force-dynamic";

/** Public plans for the marketing page, straight from the catalogue the super admin edits. */
async function publicPacks(): Promise<PublicPack[]> {
  try {
    const r = await pool.query(`select p.slug, p.name, p.price_paise, p.max_active_agents, p.max_users, p.max_concurrent, p.is_custom from packs p
      join products pr on pr.id = p.product_id where pr.slug = 'calling' and p.active order by p.is_custom, p.price_paise`);
    return r.rows.map(x => ({ slug: x.slug, name: x.name, pricePaise: Number(x.price_paise), agents: x.max_active_agents, users: x.max_users, concurrent: x.max_concurrent, custom: x.is_custom }));
  } catch (e) { console.error("public packs failed", e); return []; }
}

/** Which agent products are live, so the marketing page never calls an unlaunched one available. */
async function publicProducts(): Promise<PublicProduct[]> {
  try {
    const r = await pool.query(`select slug, launched from products`);
    return r.rows.map(x => ({ slug: x.slug, launched: Boolean(x.launched) }));
  } catch (e) { console.error("public products failed", e); return []; }
}

const STATUS_BADGE: Record<string, string> = { running: "badge-green", paused: "badge-amber", scheduled: "badge-slate" };
const CALL_BADGE: Record<string, string> = { completed: "badge-green", no_answer: "badge-slate", busy: "badge-amber", voicemail: "badge-slate", failed: "badge-red" };
const label = (s: string) => s.replace(/_/g, " ");

export default async function Home() {
  // Visitors see the marketing site; signed-in people go straight to their workspace.
  if (!(await getOptionalUser().catch(() => null))) {
    const [packs, products] = await Promise.all([publicPacks(), publicProducts()]);
    return <Landing packs={packs} products={products} />;
  }
  let session: Session, data: HomeData, agents: AgentCard[], waiting: Waiting[];
  try {
    session = await getSession();
    if (session.isTeam && !session.impersonation) redirect("/studio");
    [data, agents, waiting] = await Promise.all([loadHome(pool, session.tenantId), listAgentCards(pool, session.tenantId, session.branchIds), waitingForBusiness(pool, session.tenantId, session.branchIds)]);
  } catch (e) {
    unstable_rethrow(e);
    console.error("home load failed", e);
    return <SetupNeeded />;
  }
  const canWrite = session.role !== "viewer";
  const due: Bill[] = session.role === "tenant_admin" ? (await listBills(pool as never, session.tenantId, "business").catch(() => [])).filter(b => b.status === "sent") : [];
  const showMoney = !(session.isTeam && !session.isPlatformAdmin && session.impersonation);
  const low = showMoney && !!data.wallet && data.wallet.balancePaise <= data.wallet.lowThresholdPaise;
  const live = agents.some(a => a.state === "Live");

  return (
    <main className="page space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4"><div>
        <h1 className="page-title">{data.tenantName}</h1>
        <p className="page-sub">{live ? "Your agents are ready. Here is what needs you today." : "Here is where your setup stands."}</p></div>
        <div className="flex flex-wrap gap-3">{canWrite && live && <Link href="/campaigns/new" className="btn-primary btn-lg">Start a campaign</Link>}{data.homeDashboardId && <Link href={`/dashboards/${data.homeDashboardId}`} className="btn-secondary btn-lg">Dashboard</Link>}</div>
      </header>

      {(waiting.length > 0 || low || due.length > 0) && (
        <section aria-labelledby="attention" className="card border-amber-300 bg-amber-50">
          <h2 id="attention" className="card-title">Needs your attention</h2>
          <ul className="mt-2 divide-y divide-amber-200">
            {due.map(b => (
              <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span className="text-sm text-slate-800">Payment due: <b>{formatInr(b.totalPaise)}</b> for {b.title}.</span>
                <Link href="/billing" className="btn-primary">View and pay</Link>
              </li>
            ))}
            {waiting.map(w => (
              <li key={w.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span className="text-sm text-slate-800"><b>{w.name}</b> is ready for you to test.</span>
                <Link href={`/${w.kind === "agent" ? "agents" : "workflows"}/${w.targetId}`} className="btn-primary">{w.kind === "agent" ? "Try it" : "Review and approve"}</Link>
              </li>
            ))}
            {low && data.wallet && (
              <li className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span className="text-sm text-slate-800">Wallet is low ({formatInr(data.wallet.balancePaise)}). Calls stop when it runs out.</span>
                <Link href="/billing" className="btn-primary">Add money</Link>
              </li>
            )}
          </ul>
        </section>
      )}

      <section aria-labelledby="agents-h" className="card">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 id="agents-h" className="card-title">{session.isTeam ? "Agents" : "My agents"}</h2><Link href={session.isTeam ? "/agents" : "/agents/request"} className="text-sm font-medium text-brand hover:underline">{session.isTeam ? "Build and manage" : "Ask for an agent"}</Link></div>
        {agents.length === 0 ? (
          <div className="empty mt-3"><p className="font-medium">We are getting your agent ready</p>
            <p className="mt-1 text-sm text-slate-600">1. Tell us what the calls should achieve. 2. We build it and give it to you to test, free. 3. You say okay. 4. We make it live and you start calling.</p>
            {!session.isTeam && <Link href="/agents/request" className="btn-primary mt-3">Tell us what you need</Link>}</div>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100">{agents.map(a => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <Link href={`/agents/${a.id}`} className="font-medium text-brand hover:underline">{a.name}</Link><span className={a.badge}>{a.state}</span>
            </li>))}</ul>
        )}
      </section>

      <section aria-label="At a glance" className="grid gap-4 sm:grid-cols-3">
        {showMoney && <Link href="/billing" className="card card-hover block">
          <h2 className="stat-label">Wallet balance</h2>
          <p className="stat-value" data-testid="wallet-balance">{data.wallet ? formatInr(data.wallet.balancePaise) : "Not set up"}</p>
        </Link>}
        <Link href="/campaigns" className="card card-hover block"><h2 className="stat-label">Calls so far</h2><p className="stat-value">{data.counts.calls.toLocaleString("en-IN")}</p></Link>
        <Link href="/contacts" className="card card-hover block"><h2 className="stat-label">Contacts</h2><p className="stat-value">{data.counts.contacts.toLocaleString("en-IN")}</p></Link>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="active" className="card">
          <div className="flex items-center justify-between"><h2 id="active" className="card-title">Campaigns in progress</h2><Link href="/campaigns" className="text-sm text-brand hover:underline">All campaigns</Link></div>
          {data.activeCampaigns.length === 0 ? (
            <div className="empty mt-3"><p className="font-medium">Nothing is running</p><p className="mt-1 text-sm text-slate-600">{live ? "Add your contacts, then start a campaign." : "You can add contacts while your agent is being prepared."}</p>
              {canWrite && <Link href={data.counts.contacts ? (live ? "/campaigns/new" : "/contacts") : "/contacts/import"} className="btn-secondary mt-3">{data.counts.contacts ? (live ? "Start a campaign" : "See contacts") : "Add contacts"}</Link>}</div>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100">
              {data.activeCampaigns.map(c => {
                const pct = c.total ? Math.round((c.done / c.total) * 100) : 0;
                return (
                  <li key={c.id} className="py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Link href={`/campaigns/${c.id}`} className="font-medium text-brand hover:underline">{c.name}</Link>
                      <span className={STATUS_BADGE[c.status] ?? "badge-slate"}>{c.status}</span>
                    </div>
                    <p className="text-xs text-slate-600">{c.done} of {c.total} contacts finished · <Link href={`/campaigns/${c.id}/dashboard`} className="font-medium text-brand hover:underline">Who to follow up</Link></p>
                    <div className="mt-1 h-1.5 overflow-hidden rounded bg-slate-200" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`${c.name} progress`}><div className="h-full bg-brand" style={{ width: `${pct}%` }} /></div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section aria-labelledby="recent" className="card">
          <div className="flex items-center justify-between"><h2 id="recent" className="card-title">Recent calls</h2><Link href="/campaigns" className="text-sm text-brand hover:underline">All campaigns</Link></div>
          {data.recentResults.length === 0 ? (
            <div className="empty mt-3"><p className="font-medium">No calls yet</p><p className="mt-1 text-sm text-slate-600">Results appear here as soon as a call finishes, including test calls.</p></div>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100">
              {data.recentResults.map(r => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <Link href={`/results/call/${r.id}`} className="font-medium text-brand hover:underline">{r.contactName ?? "Unknown contact"}</Link>
                    <p className="truncate text-xs text-slate-500">{dateTimeIst(r.at)}{r.summary ? ` · ${r.summary}` : ""}</p>
                  </div>
                  <span className={CALL_BADGE[r.status] ?? "badge-slate"}>{r.outcome ?? label(r.status)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}

function SetupNeeded() {
  return (
    <main className="page">
      <div className="empty mx-auto max-w-xl text-left">
        <h1 className="page-title">We could not open your workspace</h1>
        <p className="page-sub">You may not be signed in, or the workspace is still being set up. Try again in a moment. If this keeps happening, contact support.</p>
        <p className="mt-3 text-xs text-slate-500">Developers: set DEMO_TENANT_ID (and DATABASE_URL) in the environment, or run <code>pnpm seed:demo</code> to create a demo school.</p>
        <Link href="/" className="btn-secondary mt-4">Reload</Link>
      </div>
    </main>
  );
}
