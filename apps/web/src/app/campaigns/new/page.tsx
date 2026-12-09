import { redirect } from "next/navigation";
import Link from "next/link";
import { Shell, Empty, first, type SearchParams } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { getPackMaxConcurrent, getTenantRate, getWallet, listCampaignAgents } from "@/lib/campaigns/service";
import { listsWithCounts, segmentsByList } from "@/lib/contacts/lists";
import { istToday } from "@/lib/campaigns/service";
import { allowedBranches, isRestricted } from "@/lib/auth/branch";
import Wizard from "./Wizard";

export const dynamic = "force-dynamic";

export default async function NewCampaignPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  if (ctx.role === "viewer") redirect("/campaigns?error=" + encodeURIComponent("Your role is read-only, so you cannot create campaigns."));
  const [agents, lists, segments, packMax, rate, wallet, branches] = await Promise.all([
    listCampaignAgents(db, ctx.tenantId, ctx.branchIds, ctx.liveOnly), listsWithCounts(db, ctx.tenantId, ctx.branchIds), segmentsByList(db, ctx.tenantId, ctx.branchIds),
    getPackMaxConcurrent(db, ctx.tenantId), getTenantRate(db, ctx.tenantId), getWallet(db, ctx.tenantId), allowedBranches(db, ctx.tenantId, ctx.branchIds)]);
  const blocked = agents.length === 0 ? "No calling agent is switched on yet." : lists.length === 0 ? "You need a contact list first." : null;
  return (
    <Shell title="New campaign" back={{ href: "/campaigns", label: "Campaigns" }} flash={{ error: first(sp.error) }}>
      {blocked ? <Empty title={blocked}>{agents.length === 0 ? <Link className="text-brand underline" href="/agents">See your agents</Link> : <Link className="text-brand underline" href="/contacts/import">Import contacts</Link>}</Empty> : (
        <Wizard agents={agents} lists={lists.filter(l => l.contacts > 0).map(l => ({ id: l.id, name: l.name, contacts: l.contacts, segments: segments[l.id] ?? [] }))}
          packMax={packMax} ratePaise={rate.ratePaise} walletPaise={wallet.balancePaise} today={istToday()} initialListId={first(sp.list)} branches={branches} restricted={isRestricted(ctx.branchIds)} />)}
    </Shell>
  );
}
