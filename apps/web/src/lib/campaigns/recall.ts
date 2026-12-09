import { canPlaceCall, isWithinWindow } from "@botbricks/core";
import { applyFilter, canRecall, inBucket, loadPeople, MAX_CALLS, type PeopleFilter } from "../dashboards/buckets";
import { assertWrite, audit, tx, UserError, type Ctx, type Db } from "./common";
import { callingEntitled, getCampaign, getWallet } from "./service";

/**
 * Call people with no clear answer once more, inside the same campaign so they stay on the same dashboard.
 * Only the lists in RECALL_KEYS, never do-not-call numbers, never more than MAX_CALLS calls to one person.
 * `ids` limits it to ticked people; without it, everyone in the list on screen is called.
 */
export async function callAgain(db: Db, ctx: Ctx, campaignId: string, o: { filter: PeopleFilter; ids?: string[] }, now = new Date()): Promise<number> {
  assertWrite(ctx);
  const camp = await getCampaign(db, ctx.tenantId, campaignId, ctx.branchIds);
  if (!camp) throw new UserError("That campaign was not found.");
  if (camp.channel && camp.channel !== "voice") throw new UserError("Only calling campaigns can be called again.");
  if (camp.is_test) throw new UserError("This was a test call. Make a new test call from the agent's page.");
  const { people, buckets } = await loadPeople(db, ctx.tenantId, camp, ctx.branchIds);
  const list = inBucket(applyFilter(people, o.filter), buckets, o.filter.bucket);
  const chosen = list.filter(p => canRecall(p) && (!o.ids || o.ids.includes(p.ccId))).map(p => p.ccId);
  if (!chosen.length) throw new UserError(o.ids && !o.ids.length ? "Tick at least one person first." : `Nobody here can be called again. Each person gets at most ${MAX_CALLS} calls.`);
  const clock = (h: number) => `${h % 12 || 12} ${h < 12 ? "am" : "pm"}`;
  // A running campaign keeps its own weekdays; a finished one is restarted for any day.
  if (!isWithinWindow(now, { startHour: camp.window_start, endHour: camp.window_end, days: camp.status === "running" ? camp.days : [0, 1, 2, 3, 4, 5, 6] }))
    throw new UserError(`This campaign can call only from ${clock(camp.window_start)} to ${clock(camp.window_end)} India time, on its calling days. Press Call again then.`);

  return tx(db, async c => {
    const status = (await c.query("select status from campaigns where id=$1 and tenant_id=$2 for update", [campaignId, ctx.tenantId])).rows[0].status as string;
    if (status !== "running") {
      const others = (await c.query("select count(*)::int n from campaign_contacts where campaign_id=$1 and status in ('pending','retry') and not (id = any($2::uuid[]))", [campaignId, chosen])).rows[0].n as number;
      // Starting a paused campaign would also ring everyone still waiting, which is not what was asked.
      if (others && status !== "stopped" && status !== "completed") throw new UserError(`This campaign is ${status} with ${others} people not called yet. Resume or stop it first.`);
      if (others) await c.query("update campaign_contacts set status='done', next_attempt_at=null where campaign_id=$1 and status in ('pending','retry') and not (id = any($2::uuid[]))", [campaignId, chosen]);
    }
    if ((await c.query("select status from tenants where id=$1", [ctx.tenantId])).rows[0]?.status !== "active") throw new UserError("Your account is not active, so calls cannot run. Contact support.");
    if (!(await callingEntitled(c, ctx.tenantId, now))) throw new UserError("Your calling plan has expired. Renew it to make calls.");
    const w = await getWallet(c, ctx.tenantId);
    if (!canPlaceCall({ balancePaise: w.balancePaise, creditLimitPaise: w.creditLimitPaise })) throw new UserError("Your wallet balance is too low to place calls (minimum ₹5). Top up your wallet and try again.");
    const agent = (await c.query("select status, coalesce(live_version, current_version) as version from agents where id=$1 and tenant_id=$2", [camp.agent_id, ctx.tenantId])).rows[0];
    if (agent?.status !== "active") throw new UserError("The agent is not switched on, so it cannot call.");

    // One more try each: setting attempts to one below the limit means no automatic retry afterwards.
    const done = await c.query(`update campaign_contacts cc set status='pending', attempts=greatest(m.max_attempts-1,0), next_attempt_at=null, locked_until=null, last_outcome=null
      from campaigns m where m.id=cc.campaign_id and cc.campaign_id=$1 and cc.tenant_id=$2 and cc.id = any($3::uuid[]) and cc.status not in ('dialing','skipped_dnc')`, [campaignId, ctx.tenantId, chosen]);
    // A restarted campaign speaks with the approved version of today, and is not held back by old dates or weekdays.
    if (status !== "running") await c.query("update campaigns set status='running', agent_version=$3, ends_on=null, starts_on=null, days='{0,1,2,3,4,5,6}' where id=$1 and tenant_id=$2", [campaignId, ctx.tenantId, agent.version]);
    await audit(c, ctx, "campaign.call_again", "campaign", campaignId, { people: done.rowCount, list: o.filter.bucket ?? "" });
    return done.rowCount ?? 0;
  });
}
