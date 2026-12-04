import Link from "next/link";
import { getConnection, listLocations, oauthConfigFromEnv } from "@botbricks/gbp";
import { Shell, Empty, StatusBadge, btn, btnDanger, btnGhost, card, first, istDateTime, type SearchParams } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { allowedBranches, branchCond } from "@/lib/auth/branch";
import { gbpAccess } from "@/lib/gbp";
import { connectMockAction, disconnectAction, refreshLocationsAction, saveLocationAction, syncNowAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Google Business Profile" };

/** Settings → Integrations → Google Business Profile: connect, then map each listing to a branch and the agent that writes replies. */
export default async function GoogleIntegrationPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  const flash = { error: first(sp.error), ok: first(sp.ok) };
  const back = { href: "/settings/integrations", label: "Integrations" };
  const access = await gbpAccess(ctx.tenantId);
  if (!access.enabled) return <Shell title="Google Business Profile" back={back} flash={flash}><Empty title="Coming soon">Google Business Profile agents are not available yet. <Link className="text-brand" href="/products/gbp">Tell us you are interested</Link>.</Empty></Shell>;
  if (!access.entitled) return <Shell title="Google Business Profile" back={back} flash={flash}><Empty title="No Google Business Profile plan">Your business needs a Google Business Profile plan to connect a listing. See <Link className="text-brand" href="/billing">Billing</Link> or contact support.</Empty></Shell>;
  if (ctx.role !== "tenant_admin") return <Shell title="Google Business Profile" back={back} flash={flash}><Empty title="Only a tenant admin can connect Google">Connecting a Google account lets BotBricks publish in your business&apos;s name, so it is limited to admins. You can still work on <Link className="text-brand" href="/gbp/reviews">reviews</Link> and <Link className="text-brand" href="/gbp/posts">posts</Link>.</Empty></Shell>;

  const params: unknown[] = [ctx.tenantId];
  const bc = branchCond(ctx.branchIds, "branch_id", params);
  const [conn, locations, branches, agents] = await Promise.all([
    getConnection(db, ctx.tenantId), listLocations(db, ctx), allowedBranches(db, ctx.tenantId, ctx.branchIds),
    db.query(`select id, name from agents where tenant_id=$1 and status <> 'archived' and ${bc} order by name`, params).then(r => r.rows as { id: string; name: string }[]),
  ]);
  const googleReady = !!oauthConfigFromEnv();
  const mockAllowed = process.env.NODE_ENV !== "production" || process.env.GBP_ALLOW_MOCK === "1";
  const active = conn?.status === "active";

  return (
    <Shell title="Google Business Profile" back={back} flash={flash}
      subtitle="Connect your Google account, then choose which branch each listing belongs to and which agent writes its replies. Replies wait for approval unless you turn on auto-publish for 4 and 5 star reviews.">
      <section aria-labelledby="conn" className={`${card} mb-8`}>
        <h2 id="conn" className="mb-2 text-lg font-medium">Connection</h2>
        {active ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm">
              <div className="font-medium">{conn!.provider === "mock" ? "Sample account (mock, no real Google)" : `Google account ${conn!.google_email ?? ""}`}</div>
              <div className="text-slate-600">Connected {istDateTime(conn!.connected_at)} · last sync {istDateTime(conn!.last_sync_at)}</div>
            </div>
            <div className="flex flex-wrap gap-2">
              <form action={syncNowAction}><button className={btn}>Sync reviews now</button></form>
              <form action={refreshLocationsAction}><button className={btnGhost}>Refresh listings</button></form>
              <form action={disconnectAction}><button className={btnDanger}>Disconnect</button></form>
            </div>
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            {conn?.status === "revoked" && <p className="rounded border border-amber-300 bg-amber-50 p-2 text-amber-900">Google access was removed{conn.last_error ? ` (${conn.last_error})` : ""}. Connect again to resume syncing.</p>}
            <p className="text-slate-600">BotBricks asks Google for permission to manage your Business Profile (read reviews, publish replies and posts). You can remove access at any time here or in your Google account.</p>
            <div className="flex flex-wrap gap-2">
              {googleReady ? <a className={btn} href="/api/gbp/oauth/start">Connect Google Business Profile</a>
                : <span className="text-slate-500">Google sign-in is not configured on this server yet (GOOGLE_GBP_CLIENT_ID / GOOGLE_GBP_CLIENT_SECRET).</span>}
              {mockAllowed && <form action={connectMockAction}><button className={btnGhost}>Use sample listings (no Google)</button></form>}
            </div>
          </div>
        )}
      </section>

      <section aria-labelledby="locs">
        <h2 id="locs" className="mb-1 text-lg font-medium">Listings</h2>
        <p className="mb-3 text-sm text-slate-600">A listing is only synced after you pick its agent and switch it on. The agent&apos;s instructions, knowledge, tone and languages are used to draft replies and posts.</p>
        {locations.length === 0 ? <Empty title="No listings yet">{active ? "Use “Refresh listings” to load them from Google." : "Connect Google first."}</Empty> : (
          <ul className="space-y-3">{locations.map(l => (
            <li key={l.id} className={card}>
              <form action={saveLocationAction} className="grid gap-3 md:grid-cols-[1.4fr_1fr_1fr_auto] md:items-end">
                <input type="hidden" name="id" value={l.id} />
                <div className="min-w-0">
                  <div className="flex items-center gap-2"><span className="font-medium">{l.title}</span><StatusBadge status={l.enabled ? "running" : "paused"} /></div>
                  {l.address && <div className="text-xs text-slate-500">{l.address}</div>}
                  <div className="text-xs text-slate-500">Last synced {istDateTime(l.last_synced_at)}{l.last_error ? <span className="text-red-700"> · {l.last_error}</span> : null}</div>
                </div>
                <label className="text-sm">Branch
                  <select name="branchId" defaultValue={l.branch_id ?? ""} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-sm">
                    <option value="">{ctx.branchIds?.length ? "Choose a branch" : "No branch (whole business)"}</option>
                    {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select></label>
                <label className="text-sm">Agent that writes replies
                  <select name="agentId" defaultValue={l.agent_id ?? ""} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-sm">
                    <option value="">Choose an agent</option>
                    {agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select></label>
                <div className="flex flex-col gap-1 text-sm">
                  <label className="inline-flex items-center gap-2"><input type="checkbox" name="enabled" defaultChecked={l.enabled} />Sync this listing</label>
                  <label className="inline-flex items-center gap-2" title="1 to 3 star reviews always wait for approval"><input type="checkbox" name="autoPublish" defaultChecked={l.auto_publish_positive} />Auto-publish 4–5★ replies</label>
                  <button className={`${btnGhost} mt-1`}>Save</button>
                </div>
              </form>
            </li>))}</ul>)}
        {agents.length === 0 && <p className="mt-3 text-sm text-slate-600">You have no agents yet. <Link className="text-brand" href="/agents/new">Create one</Link> (its instructions and knowledge are reused for Google replies).</p>}
      </section>
      <p className="mt-8 text-xs text-slate-500">Google&apos;s Q&amp;A API was discontinued in November 2025, so questions on your listing cannot be answered through BotBricks.</p>
    </Shell>
  );
}
