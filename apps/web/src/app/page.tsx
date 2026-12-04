import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { BRAND } from "@botbricks/config";
import { pool } from "@/lib/db";
import { getSession, type Session } from "@/lib/session";
import { loadHome, checklist, type HomeData } from "@/lib/home";
import { PRODUCT_TILES, ONBOARDING_STEPS } from "@/lib/products";
import { dateTimeIst, formatInr } from "@/lib/billing/format";

export const dynamic = "force-dynamic";
export const metadata = { title: "Home" };

const STATUS_BADGE: Record<string, string> = { running: "badge-green", paused: "badge-amber", scheduled: "badge-slate" };
const CALL_BADGE: Record<string, string> = { completed: "badge-green", no_answer: "badge-slate", busy: "badge-amber", voicemail: "badge-slate", failed: "badge-red" };
const label = (s: string) => s.replace(/_/g, " ");

export default async function Home() {
  let session: Session, data: HomeData;
  try {
    session = await getSession();
    data = await loadHome(pool, session.tenantId);
  } catch (e) {
    unstable_rethrow(e);
    console.error("home load failed", e);
    return <SetupNeeded />;
  }
  const done = checklist(data.counts);
  const doneCount = ONBOARDING_STEPS.filter(s => done[s.key]).length;
  const nextStep = ONBOARDING_STEPS.find(s => !done[s.key]);
  const canWrite = session.role !== "viewer";
  const low = data.wallet && data.wallet.balancePaise <= data.wallet.lowThresholdPaise;

  return (
    <main className="page space-y-6">
      <header>
        <p className="text-sm text-slate-500">{BRAND.name}{data.categoryName ? ` · ${data.categoryName}` : ""}</p>
        <h1 className="page-title">Welcome, {data.tenantName}</h1>
        <p className="page-sub">{BRAND.tagline}</p>
      </header>

      <section aria-label="At a glance" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className={`card ${low ? "border-amber-300 bg-amber-50" : ""}`}>
          <h2 className="text-sm font-medium text-slate-600">Wallet balance</h2>
          <p className="mt-1 text-2xl font-semibold" data-testid="wallet-balance">{data.wallet ? formatInr(data.wallet.balancePaise) : "Not set up"}</p>
          <p className="mt-1 text-xs text-slate-600">{low ? "Running low. Calls stop when the balance runs out." : "Calls are billed per minute from this balance."}</p>
          <Link href="/billing" className="mt-2 inline-block text-sm font-medium text-brand hover:underline">{low ? "Top up now" : "Top up or view usage"}</Link>
        </div>
        {[
          { k: "Calls so far", v: data.counts.calls, href: "/results" },
          { k: "Contacts", v: data.counts.contacts, href: "/contacts" },
          { k: "Agents", v: data.counts.agents, href: "/agents" },
        ].map(s => (
          <Link key={s.k} href={s.href} className="card block hover:shadow">
            <h2 className="text-sm font-medium text-slate-600">{s.k}</h2>
            <p className="mt-1 text-2xl font-semibold">{s.v.toLocaleString("en-IN")}</p>
          </Link>
        ))}
      </section>

      <div className="grid gap-6 lg:grid-cols-5">
        <section aria-labelledby="checklist" className="card lg:col-span-2">
          <div className="flex items-center justify-between gap-2">
            <h2 id="checklist" className="card-title">Get started</h2>
            <span className="text-xs text-slate-600" aria-live="polite">{doneCount} of {ONBOARDING_STEPS.length} done</span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded bg-slate-200" role="progressbar" aria-valuemin={0} aria-valuemax={ONBOARDING_STEPS.length} aria-valuenow={doneCount} aria-label="Onboarding progress">
            <div className="h-full bg-brand" style={{ width: `${(doneCount / ONBOARDING_STEPS.length) * 100}%` }} />
          </div>
          <ol className="mt-4 space-y-3">
            {ONBOARDING_STEPS.map((s, i) => {
              const ok = done[s.key];
              return (
                <li key={s.key} className="flex gap-3">
                  <span aria-hidden="true" className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-semibold ${ok ? "bg-green-600 text-white" : "border border-slate-300 text-slate-600"}`}>{ok ? "✓" : i + 1}</span>
                  <div className="min-w-0">
                    <p className={`text-sm font-medium ${ok ? "text-slate-500 line-through" : "text-slate-900"}`}>{s.title}<span className="sr-only">{ok ? " (done)" : " (to do)"}</span></p>
                    {!ok && <p className="text-xs text-slate-600">{s.hint}</p>}
                    {!ok && canWrite && nextStep?.key === s.key && <Link href={s.href} className="btn-primary mt-2">{s.cta}</Link>}
                  </div>
                </li>
              );
            })}
          </ol>
          {doneCount === ONBOARDING_STEPS.length && <p className="mt-4 rounded bg-green-50 p-2 text-sm text-green-800">All set. Your agents are working.</p>}
        </section>

        <div className="space-y-6 lg:col-span-3">
          <section aria-labelledby="active" className="card">
            <div className="flex items-center justify-between"><h2 id="active" className="card-title">Active campaigns</h2><Link href="/campaigns" className="text-sm text-brand hover:underline">All campaigns</Link></div>
            {data.activeCampaigns.length === 0 ? (
              <div className="empty mt-3"><p className="font-medium">No campaigns running</p><p className="mt-1 text-sm text-slate-600">A campaign calls a contact list with one of your agents.</p>
                {canWrite && <Link href="/campaigns/new" className="btn-secondary mt-3">Start a campaign</Link>}</div>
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
                      <p className="text-xs text-slate-600">Agent: {c.agentName} · {c.done} of {c.total} contacts finished</p>
                      <div className="mt-1 h-1.5 overflow-hidden rounded bg-slate-200" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`${c.name} progress`}><div className="h-full bg-brand" style={{ width: `${pct}%` }} /></div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section aria-labelledby="recent" className="card">
            <div className="flex items-center justify-between"><h2 id="recent" className="card-title">Recent results</h2><Link href="/results" className="text-sm text-brand hover:underline">All results</Link></div>
            {data.recentResults.length === 0 ? (
              <div className="empty mt-3"><p className="font-medium">No calls yet</p><p className="mt-1 text-sm text-slate-600">Results appear here as soon as your agent finishes a call, including test calls.</p></div>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100">
                {data.recentResults.map(r => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                    <div className="min-w-0">
                      <Link href={`/results/call/${r.id}`} className="font-medium text-brand hover:underline">{r.contactName ?? "Unknown contact"}</Link>
                      <span className="text-slate-600"> · {r.agentName}</span>
                      <p className="truncate text-xs text-slate-500">{dateTimeIst(r.at)}{r.summary ? ` · ${r.summary}` : ""}</p>
                    </div>
                    <span className={CALL_BADGE[r.status] ?? "badge-slate"}>{r.outcome ?? label(r.status)}</span>
                  </li>
                ))}
              </ul>
            )}
            {data.homeDashboardId && <Link href={`/dashboards/${data.homeDashboardId}`} className="btn-secondary mt-3">Open my dashboard</Link>}
          </section>
        </div>
      </div>

      <section aria-labelledby="products">
        <h2 id="products" className="card-title mb-3">Agent products</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {PRODUCT_TILES.map(p => (
            <Link key={p.slug} href={p.href} className={`card block hover:shadow ${p.launched ? "border-brand" : "border-dashed bg-white/70"}`}>
              <div className="font-medium">{p.name}</div>
              <p className="mt-1 text-sm text-slate-600">{p.blurb}</p>
              <span className={`mt-3 ${p.launched ? "badge-green" : "badge-slate"}`}>{p.launched ? "Live" : "Coming soon"}</span>
            </Link>
          ))}
        </div>
      </section>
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
