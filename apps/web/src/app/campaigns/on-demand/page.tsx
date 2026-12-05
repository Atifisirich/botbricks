import { redirect } from "next/navigation";
import { formatInr } from "@botbricks/core";
import { dispatchTick, voiceProviderFromEnv } from "@botbricks/jobs";
import { pool } from "@/lib/db";
import { Shell, card, btn, first, input, label, type SearchParams } from "@/lib/campaigns/ui";
import { requireCtx, guarded } from "@/lib/campaigns/action";
import { createOnDemandCall, getTenantRate, getWallet, listCampaignAgents } from "@/lib/campaigns/service";
import { allowedBranches, isRestricted } from "@/lib/auth/branch";

export const dynamic = "force-dynamic";

async function callNow(f: FormData) {
  "use server";
  return guarded("/campaigns/on-demand", async () => {
    const { ctx, db } = await requireCtx();
    const r = await createOnDemandCall(db, ctx, { agentId: String(f.get("agentId") ?? ""), name: String(f.get("name") ?? ""), phone: String(f.get("phone") ?? ""), branchId: String(f.get("branchId") ?? "") || null });
    // Dial now (same dispatcher and checks as the scheduler, limited to this call) instead of waiting for the next cron tick.
    let placed = false;
    if (r.startsNow) {
      try { placed = (await dispatchTick(pool, voiceProviderFromEnv(), { globalLimit: Number(process.env.GLOBAL_CALL_LIMIT || "20"), campaignId: r.campaignId })).placed > 0; }
      catch (e) { console.error("on-demand dispatch failed; the scheduler will retry", e); }
    }
    return { to: `/campaigns/${r.campaignId}`, ok: placed ? "Calling now. Your phone should ring in a few seconds." : r.startsNow ? "The call is queued and will be placed shortly." : "The call is queued. Calls are only placed between 9:00 AM and 9:00 PM IST, so it will start at the next opening." };
  });
}

export default async function OnDemandPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  if (ctx.role === "viewer") redirect("/campaigns?error=" + encodeURIComponent("Your role is read-only, so you cannot place calls."));
  const [agents, rate, wallet, branches] = await Promise.all([listCampaignAgents(db, ctx.tenantId, ctx.branchIds), getTenantRate(db, ctx.tenantId), getWallet(db, ctx.tenantId), allowedBranches(db, ctx.tenantId, ctx.branchIds)]);
  const restricted = isRestricted(ctx.branchIds);
  return (
    <Shell title="Call one number" back={{ href: "/campaigns", label: "Campaigns" }} flash={{ error: first(sp.error) }}
      subtitle={`One call to one person, using the agent's current version. Billed per started minute at ${formatInr(rate.ratePaise)} (excl. GST). Wallet: ${formatInr(wallet.balancePaise)}.`}>
      {agents.length === 0 ? <p className="text-sm text-slate-600">You need an active calling agent first.</p> : (
        <form action={callNow} className={`${card} max-w-lg`}>
          <label className={label} htmlFor="agentId">Agent</label>
          <select id="agentId" name="agentId" className={input}>{agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
          {branches.length > 0 && !(restricted && branches.length === 1) && (<>
            <label className={`${label} mt-3`} htmlFor="branchId">Branch</label>
            <select id="branchId" name="branchId" className={input} defaultValue="">
              <option value="">{restricted ? "Same as the agent" : "Same as the agent (or whole business)"}</option>
              {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
            <p className="mt-1 text-xs text-slate-500">Decides who can see this call and its result.</p></>)}
          <label className={`${label} mt-3`} htmlFor="name">Contact name</label><input id="name" name="name" className={input} placeholder="e.g. Mrs. Rao" />
          <label className={`${label} mt-3`} htmlFor="phone">Phone (India)</label><input id="phone" name="phone" inputMode="tel" required className={input} placeholder="98765 43210" />
          <p className="mt-2 text-xs text-slate-500">Numbers on a do-not-contact list cannot be called. The call follows the same 9 AM–9 PM IST rule as campaigns.</p>
          <button className={`${btn} mt-4`}>Place call</button>
        </form>)}
    </Shell>
  );
}
