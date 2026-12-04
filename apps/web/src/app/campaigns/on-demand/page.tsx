import { redirect } from "next/navigation";
import { Shell, card, btn, first, input, label, type SearchParams } from "@/lib/campaigns/ui";
import { requireCtx, guarded } from "@/lib/campaigns/action";
import { createOnDemandCall, getTenantRate, getWallet, listCampaignAgents } from "@/lib/campaigns/service";

export const dynamic = "force-dynamic";

async function callNow(f: FormData) {
  "use server";
  return guarded("/campaigns/on-demand", async () => {
    const { ctx, db } = await requireCtx();
    const r = await createOnDemandCall(db, ctx, { agentId: String(f.get("agentId") ?? ""), name: String(f.get("name") ?? ""), phone: String(f.get("phone") ?? "") });
    return { to: `/campaigns/${r.campaignId}`, ok: r.startsNow ? "The call is queued and will be placed within a minute." : "The call is queued. Calls are only placed between 9:00 AM and 9:00 PM IST, so it will start at the next opening." };
  });
}

export default async function OnDemandPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  if (ctx.role === "viewer") redirect("/campaigns?error=" + encodeURIComponent("Your role is read-only, so you cannot place calls."));
  const [agents, rate, wallet] = await Promise.all([listCampaignAgents(db, ctx.tenantId, ctx.branchIds), getTenantRate(db, ctx.tenantId), getWallet(db, ctx.tenantId)]);
  return (
    <Shell title="Call one number" back={{ href: "/campaigns", label: "Campaigns" }} flash={{ error: first(sp.error) }}
      subtitle={`One call to one person, using the agent's current version. Billed per started minute at ₹${(rate.ratePaise / 100).toFixed(2)} (excl. GST). Wallet: ₹${(wallet.balancePaise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}.`}>
      {agents.length === 0 ? <p className="text-sm text-slate-600">You need an active calling agent first.</p> : (
        <form action={callNow} className={`${card} max-w-lg`}>
          <label className={label} htmlFor="agentId">Agent</label>
          <select id="agentId" name="agentId" className={input}>{agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
          <label className={`${label} mt-3`} htmlFor="name">Contact name</label><input id="name" name="name" className={input} placeholder="e.g. Mrs. Rao" />
          <label className={`${label} mt-3`} htmlFor="phone">Phone (India)</label><input id="phone" name="phone" inputMode="tel" required className={input} placeholder="98765 43210" />
          <p className="mt-2 text-xs text-slate-500">Numbers on a do-not-contact list cannot be called. The call follows the same 9 AM–9 PM IST rule as campaigns.</p>
          <button className={`${btn} mt-4`}>Place call</button>
        </form>)}
    </Shell>
  );
}
