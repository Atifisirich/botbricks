import { ruleFor } from "@botbricks/channels";
import { actRank, chartsFor } from "../agents/constants";
import type { AgentConfig } from "../agents/schema";
import { z } from "zod";
import type { Pool } from "pg";
import { completeCampaignIfDone } from "@botbricks/jobs";
import { callLimitSql, canPlaceCall, isWithinWindow, toE164IN } from "@botbricks/core";
import { UserError, assertWrite, audit, isUuid, num, tx, type Ctx, type Db, type Q } from "./common";
import { DEFAULT_RATE_PAISE, RETRY_OUTCOME_OPTIONS, checkConcurrency, estimateCost, validateWindow, type CostEstimate } from "./rules";
import { loadDncSets } from "../contacts/import";
import { normalizeTags } from "../contacts/mapping";
import { branchAllowed, branchCond, chooseBranch, isRestricted, type BranchIds } from "../auth/branch";

/* ---------- lookups ---------- */

export interface AgentOption { id: string; name: string; status: string; currentVersion: number; hasVersion: boolean; expectedMinutes: number;
  /** What the dashboard will show, to check before starting. */
  sees: { toDo: string[]; charts: string[] } }

/** Calling agents the tenant can run a campaign with (not archived/paused). */
export async function listCampaignAgents(db: Q, tenantId: string, branchIds?: BranchIds, liveOnly = false): Promise<AgentOption[]> {
  const params: unknown[] = [tenantId];
  const bc = branchCond(branchIds, "a.branch_id", params);
  const rows = (await db.query(`select a.id, a.name, a.status, coalesce(a.live_version, a.current_version) as current_version, v.config
    from agents a join products p on p.id=a.product_id and p.slug='calling'
    left join agent_versions v on v.agent_id=a.id and v.version=coalesce(a.live_version, a.current_version)
    where a.tenant_id=$1 and a.status in (${liveOnly ? "'active'" : "'active','draft'"}) and ${bc} order by a.name`, params)).rows;
  return rows.map(r => {
    const maxSec = Number((r.config as Record<string, unknown> | null)?.maxDurationSec ?? (r.config as Record<string, unknown> | null)?.max_duration_sec ?? 120);
    const config = (r.config ?? {}) as Partial<AgentConfig>, results = config.outcomes ?? [];
    const toDo = results.filter(o => ruleFor(o, config.resultRules).group !== "closed").sort((a, b) => actRank(a, results, !!config.dashboard) - actRank(b, results, !!config.dashboard));
    return { id: r.id, name: r.name, status: r.status, currentVersion: r.current_version, hasVersion: !!r.config, expectedMinutes: Math.max(1, Math.min(10, Math.round(maxSec / 120))),
      sees: { toDo, charts: chartsFor(config.dashboard, config.fields ?? [], config.details).map(x => x.label) } };
  });
}

/** Per-minute rate for the calling product: tenant rate card, else platform default rate card, else ₹7. */
export async function getTenantRate(db: Q, tenantId: string): Promise<{ ratePaise: number; pulseSeconds: number; source: "tenant" | "platform" | "default" }> {
  const rc = (await db.query(`select rate_paise, pulse_seconds, tenant_id from rate_cards
    where product_id=(select id from products where slug='calling') and (tenant_id=$1 or tenant_id is null)
    order by (tenant_id is not null) desc limit 1`, [tenantId])).rows[0];
  if (!rc) return { ratePaise: DEFAULT_RATE_PAISE, pulseSeconds: 60, source: "default" };
  return { ratePaise: num(rc.rate_paise), pulseSeconds: rc.pulse_seconds, source: rc.tenant_id ? "tenant" : "platform" };
}

/** Calls at once this business may make: the super admin's setting for it, else its pack's limit. */
export async function getPackMaxConcurrent(db: Q, tenantId: string): Promise<number> {
  const r = (await db.query(`select ${callLimitSql("$1::text", "(select max_concurrent from entitlements where tenant_id=$1::uuid and product_id=(select id from products where slug='calling'))")} as n`, [tenantId])).rows[0];
  return Math.max(1, num(r?.n));
}

/** Change how many calls one campaign makes at once, any time before it finishes. Calls already talking are not touched. */
export async function setCampaignConcurrency(db: Db, ctx: Ctx, campaignId: string, requested: number): Promise<number> {
  assertWrite(ctx);
  if (!isUuid(campaignId)) throw new UserError("That campaign was not found.");
  if (!Number.isInteger(requested) || requested < 1) throw new UserError("Calls at once must be a whole number, at least 1.");
  const check = checkConcurrency(requested, await getPackMaxConcurrent(db, ctx.tenantId));
  if (!check.ok) throw new UserError(check.message!);
  return tx(db, async c => {
    const camp = (await c.query("select c.status, c.concurrency, coalesce(c.branch_id, a.branch_id) as branch_id from campaigns c join agents a on a.id=c.agent_id where c.id=$1 and c.tenant_id=$2 for update of c", [campaignId, ctx.tenantId])).rows[0];
    if (!camp || !branchAllowed(ctx.branchIds, camp.branch_id)) throw new UserError("That campaign was not found.");
    if (!["draft", "scheduled", "running", "paused"].includes(camp.status)) throw new UserError(`A ${camp.status} campaign cannot be changed.`);
    await c.query("update campaigns set concurrency=$3 where id=$1 and tenant_id=$2", [campaignId, ctx.tenantId, requested]);
    await audit(c, ctx, "campaign.concurrency", "campaign", campaignId, { from: camp.concurrency, to: requested });
    return requested;
  });
}

/** True when the tenant's calling entitlement exists and has not expired (no entitlement => cannot call). */
export async function callingEntitled(db: Q, tenantId: string, now = new Date()): Promise<boolean> {
  const r = (await db.query("select expires_at from entitlements where tenant_id=$1 and product_id=(select id from products where slug='calling')", [tenantId])).rows[0];
  return !!r && (!r.expires_at || new Date(r.expires_at) > now);
}

export async function getWallet(db: Q, tenantId: string) {
  const w = (await db.query("select balance_paise, credit_limit_paise from wallets where tenant_id=$1", [tenantId])).rows[0];
  return { balancePaise: num(w?.balance_paise), creditLimitPaise: num(w?.credit_limit_paise) };
}

/** Contacts of a list (optionally one segment/tag) split into callable vs blocked by do-not-contact. */
export async function eligibleContacts(db: Q, tenantId: string, listId: string, tag?: string | null) {
  const params: unknown[] = [tenantId, listId]; let w = "c.tenant_id=$1 and c.list_id=$2";
  if (tag) { params.push(tag.toLowerCase()); w += ` and $3 = any(c.tags)`; }
  const rows = (await db.query(`select c.id, c.phone from contacts c where ${w}`, params)).rows as { id: string; phone: string }[];
  const dnc = await loadDncSets(db, tenantId);
  const callable = rows.filter(r => !dnc.tenant.has(r.phone) && !dnc.global.has(r.phone));
  const blocked = rows.filter(r => dnc.tenant.has(r.phone) || dnc.global.has(r.phone));
  return { callable, blocked };
}

export async function previewCost(db: Q, tenantId: string, o: { listId: string; tag?: string | null; expectedMinutes: number }, branchIds?: BranchIds): Promise<CostEstimate & { blockedByDnc: number; rateSource: string }> {
  if (!isUuid(o.listId)) throw new UserError("Choose a contact list first.");
  const lp: unknown[] = [o.listId, tenantId];
  const owns = (await db.query(`select 1 from contact_lists l where l.id=$1 and l.tenant_id=$2 and ${branchCond(branchIds, "l.branch_id", lp)}`, lp)).rowCount;
  if (!owns) throw new UserError("That contact list was not found.");
  const [{ callable, blocked }, rate, wallet] = await Promise.all([eligibleContacts(db, tenantId, o.listId, o.tag), getTenantRate(db, tenantId), getWallet(db, tenantId)]);
  const est = estimateCost({ contacts: callable.length, expectedMinutes: o.expectedMinutes, ratePaise: rate.ratePaise, balancePaise: wallet.balancePaise, pulseSeconds: rate.pulseSeconds });
  return { ...est, blockedByDnc: blocked.length, rateSource: rate.source };
}

/* ---------- create ---------- */

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Dates must look like 2026-12-31.").nullable().optional();
export const CampaignInput = z.object({
  name: z.string().trim().min(1, "Give the campaign a name.").max(120),
  agentId: z.string().refine(isUuid, "Choose an agent."),
  listId: z.string().refine(isUuid, "Choose a contact list."),
  tag: z.string().trim().max(40).nullable().optional(),
  windowStart: z.number().int(), windowEnd: z.number().int(),
  days: z.array(z.number().int()).min(1, "Pick at least one day of the week."),
  startsOn: ymd, endsOn: ymd,
  maxAttempts: z.number().int().min(1, "Attempts must be at least 1.").max(5, "At most 5 attempts per contact."),
  retryGapMinutes: z.number().int().min(15, "Wait at least 15 minutes between attempts.").max(1440, "Retry gap can be at most 24 hours."),
  retryOutcomes: z.array(z.enum(RETRY_OUTCOME_OPTIONS.map(o => o.value) as [string, ...string[]])),
  concurrency: z.number().int(),
  branchId: z.string().refine(isUuid).nullable().optional(),
});
export type CampaignInput = z.infer<typeof CampaignInput>;

export const istToday = (now = new Date()) => new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10);

export function validateCampaignInput(raw: unknown, packMax: number, now = new Date()): { input?: CampaignInput; errors: string[] } {
  const p = CampaignInput.safeParse(raw);
  if (!p.success) return { errors: p.error.issues.map(i => i.message) };
  const i = p.data; const errors: string[] = [];
  errors.push(...validateWindow({ startHour: i.windowStart, endHour: i.windowEnd, days: i.days }));
  const c = checkConcurrency(i.concurrency, packMax); if (!c.ok) errors.push(c.message!);
  if (i.startsOn && i.endsOn && i.endsOn < i.startsOn) errors.push("The end date must be on or after the start date.");
  if (i.endsOn && i.endsOn < istToday(now)) errors.push("The end date is in the past.");
  return { input: i, errors };
}

/** Create a draft campaign and snapshot its contacts. Do-not-contact numbers are recorded as skipped and never dialled. */
export async function createCampaign(db: Db, ctx: Ctx, raw: unknown, now = new Date()): Promise<{ id: string; contacts: number; skippedDnc: number }> {
  assertWrite(ctx);
  const packMax = await getPackMaxConcurrent(db, ctx.tenantId);
  const { input, errors } = validateCampaignInput(raw, packMax, now);
  if (errors.length || !input) throw new UserError(errors[0] ?? "Please check the campaign details.");

  return tx(db, async c => {
    const agent = (await c.query("select id, status, coalesce(live_version, current_version) as current_version, branch_id from agents where id=$1 and tenant_id=$2 and product_id=(select id from products where slug='calling')", [input.agentId, ctx.tenantId])).rows[0];
    if (!agent || !branchAllowed(ctx.branchIds, agent.branch_id)) throw new UserError("That agent was not found.");
    if (!["active", "draft"].includes(agent.status)) throw new UserError("This agent is paused or archived. Activate it before launching a campaign.");
    if (ctx.liveOnly && agent.status !== "active") throw new UserError("This agent is not switched on yet. It can be used once it is approved and live.");
    const ver = (await c.query("select 1 from agent_versions where agent_id=$1 and version=$2", [agent.id, agent.current_version])).rowCount;
    if (!ver) throw new UserError("This agent has no saved version yet. Save the agent in the builder first.");
    const list = (await c.query("select branch_id from contact_lists where id=$1 and tenant_id=$2", [input.listId, ctx.tenantId])).rows[0];
    if (!list || !branchAllowed(ctx.branchIds, list.branch_id)) throw new UserError("That contact list was not found.");
    // Restricted members: the campaign inherits the branch of its list/agent (or must pick one of their own); it can never sit outside their set.
    let branchId: string | null = input.branchId ?? null;
    if (isRestricted(ctx.branchIds)) {
      const pick = chooseBranch(ctx.branchIds, branchId ?? list.branch_id ?? agent.branch_id);
      if ("error" in pick) throw new UserError(pick.error);
      branchId = pick.branchId;
    }
    if (branchId) {
      const b = (await c.query("select 1 from branches where id=$1 and tenant_id=$2", [branchId, ctx.tenantId])).rowCount;
      if (!b) throw new UserError("That branch was not found.");
    }
    const tag = input.tag ? normalizeTags(input.tag)[0] ?? null : null;
    const { callable, blocked } = await eligibleContacts(c, ctx.tenantId, input.listId, tag);
    if (!callable.length) throw new UserError(blocked.length ? "Every contact in this selection is on a do-not-contact list." : "This list has no contacts. Import contacts first.");

    const camp = (await c.query(`insert into campaigns(tenant_id,agent_id,agent_version,list_id,branch_id,name,status,window_start,window_end,days,starts_on,ends_on,max_attempts,retry_gap_minutes,retry_outcomes,concurrency)
      values ($1,$2,$3,$4,$5,$6,'draft',$7,$8,$9,$10,$11,$12,$13,$14,$15) returning id`,
      [ctx.tenantId, agent.id, agent.current_version, input.listId, branchId, input.name, input.windowStart, input.windowEnd, [...new Set(input.days)].sort(),
       input.startsOn ?? null, input.endsOn ?? null, input.maxAttempts, input.retryGapMinutes, input.retryOutcomes, input.concurrency])).rows[0].id as string;
    await c.query("insert into campaign_contacts(tenant_id,campaign_id,contact_id) select $1,$2,x from unnest($3::uuid[]) x", [ctx.tenantId, camp, callable.map(r => r.id)]);
    if (blocked.length) await c.query("insert into campaign_contacts(tenant_id,campaign_id,contact_id,status,last_outcome) select $1,$2,x,'skipped_dnc','do_not_contact' from unnest($3::uuid[]) x", [ctx.tenantId, camp, blocked.map(r => r.id)]);
    await audit(c, ctx, "campaign.create", "campaign", camp, { contacts: callable.length, skippedDnc: blocked.length, agentVersion: agent.current_version });
    return { id: camp, contacts: callable.length, skippedDnc: blocked.length };
  });
}

/* ---------- controls ---------- */

export type CampaignAction = "start" | "pause" | "resume" | "stop";
const TRANSITIONS: Record<CampaignAction, { from: string[]; to: string }> = {
  start: { from: ["draft", "scheduled"], to: "running" },
  pause: { from: ["running"], to: "paused" },
  resume: { from: ["paused"], to: "running" },
  stop: { from: ["draft", "scheduled", "running", "paused"], to: "stopped" },
};
export const nextStatus = (status: string, a: CampaignAction): string | null => TRANSITIONS[a].from.includes(status) ? TRANSITIONS[a].to : null;

export async function setCampaignStatus(db: Db, ctx: Ctx, campaignId: string, action: CampaignAction): Promise<string> {
  assertWrite(ctx);
  if (!isUuid(campaignId)) throw new UserError("That campaign was not found.");
  return tx(db, async c => {
    const camp = (await c.query("select c.status, coalesce(c.branch_id, a.branch_id) as branch_id from campaigns c join agents a on a.id=c.agent_id where c.id=$1 and c.tenant_id=$2 for update of c", [campaignId, ctx.tenantId])).rows[0];
    if (!camp || !branchAllowed(ctx.branchIds, camp.branch_id)) throw new UserError("That campaign was not found.");
    const to = nextStatus(camp.status, action);
    if (!to) throw new UserError(`A ${camp.status} campaign cannot be ${action === "stop" ? "stopped" : action === "start" ? "started" : action === "pause" ? "paused" : "resumed"}.`);
    if (to === "running") {
      const t = (await c.query("select status from tenants where id=$1", [ctx.tenantId])).rows[0];
      if (t?.status !== "active") throw new UserError("Your account is not active, so campaigns cannot run. Contact support.");
      if (!(await callingEntitled(c, ctx.tenantId))) throw new UserError("Your calling plan has expired. Renew it to run campaigns.");
      const w = await getWallet(c, ctx.tenantId);
      if (!canPlaceCall({ balancePaise: w.balancePaise, creditLimitPaise: w.creditLimitPaise })) throw new UserError("Your wallet balance is too low to place calls (minimum ₹5). Top up your wallet and try again.");
    }
    await c.query("update campaigns set status=$3 where id=$1 and tenant_id=$2", [campaignId, ctx.tenantId, to]);
    if (to === "stopped") await c.query("update campaign_contacts set locked_until=null where campaign_id=$1 and tenant_id=$2 and status in ('pending','retry')", [campaignId, ctx.tenantId]);
    await audit(c, ctx, `campaign.${action}`, "campaign", campaignId, { from: camp.status, to });
    return to;
  });
}

/* ---------- reading ---------- */

export interface CampaignRow { id: string; name: string; status: string; agent_name: string; list_name: string; created_at: Date; total: number; done: number; skipped: number }
export async function listCampaigns(db: Q, tenantId: string, branchIds?: BranchIds): Promise<CampaignRow[]> {
  const params: unknown[] = [tenantId];
  const bc = branchCond(branchIds, "coalesce(c.branch_id, a.branch_id)", params);
  return (await db.query(`select c.id, c.name, c.status, a.name as agent_name, l.name as list_name, c.created_at,
      count(cc.id)::int as total, count(cc.id) filter (where cc.status='done')::int as done, count(cc.id) filter (where cc.status='skipped_dnc')::int as skipped
    from campaigns c join agents a on a.id=c.agent_id join contact_lists l on l.id=c.list_id left join campaign_contacts cc on cc.campaign_id=c.id
    where c.tenant_id=$1 and not c.is_test and ${bc} group by c.id, a.name, l.name order by c.created_at desc`, params)).rows;
}

export async function getCampaign(db: Q, tenantId: string, id: string, branchIds?: BranchIds) {
  if (!isUuid(id)) return null;
  const params: unknown[] = [id, tenantId];
  const bc = branchCond(branchIds, "coalesce(c.branch_id, a.branch_id)", params);
  const r = (await db.query(`select c.*, a.name as agent_name, a.product_id, l.name as list_name from campaigns c join agents a on a.id=c.agent_id join contact_lists l on l.id=c.list_id
    where c.id=$1 and c.tenant_id=$2 and ${bc}`, params)).rows[0];
  return r ?? null;
}

export interface Progress {
  status: string; total: number; pending: number; retry: number; dialing: number; done: number; skippedDnc: number;
  callsPlaced: number; answered: number; spentPaise: number; percent: number;
}
export async function getProgress(db: Q, tenantId: string, campaignId: string, branchIds?: BranchIds): Promise<Progress | null> {
  const cp: unknown[] = [campaignId, tenantId];
  const camp = (await db.query(`select c.status from campaigns c join agents a on a.id=c.agent_id where c.id=$1 and c.tenant_id=$2 and ${branchCond(branchIds, "coalesce(c.branch_id, a.branch_id)", cp)}`, cp)).rows[0];
  if (!camp) return null;
  const cc = (await db.query("select status, count(*)::int n from campaign_contacts where campaign_id=$1 and tenant_id=$2 group by status", [campaignId, tenantId])).rows as { status: string; n: number }[];
  const by = (s: string) => cc.find(r => r.status === s)?.n ?? 0;
  const total = cc.reduce((a, r) => a + r.n, 0);
  const calls = (await db.query(`select count(*)::int placed, count(*) filter (where status='completed')::int answered from conversations where campaign_id=$1 and tenant_id=$2`, [campaignId, tenantId])).rows[0];
  const spent = (await db.query(`select coalesce(sum(u.amount_paise),0) s from usage_records u join conversations v on v.id=u.conversation_id where v.campaign_id=$1 and v.tenant_id=$2`, [campaignId, tenantId])).rows[0];
  let status = camp.status as string;
  // Nothing worker-side marks a finished campaign, so mark it here the first time anyone looks.
  if (status === "running" && total > 0 && by("pending") + by("retry") + by("dialing") === 0) {
    await completeCampaignIfDone(db as Pool, tenantId, campaignId); // also queues the campaign.completed webhook, once
    status = "completed";
  }
  const finished = by("done") + by("skipped_dnc");
  return { status, total, pending: by("pending"), retry: by("retry"), dialing: by("dialing"), done: by("done"), skippedDnc: by("skipped_dnc"),
    callsPlaced: calls.placed, answered: calls.answered, spentPaise: num(spent.s), percent: total ? Math.round((finished / total) * 100) : 0 };
}

/* ---------- single on-demand call ---------- */

/**
 * Place one call to one number. Implemented as a one-contact campaign so it goes through exactly the same
 * dispatcher, window, DNC and billing rules as any other call.
 */
export async function createOnDemandCall(db: Db, ctx: Ctx, o: { agentId: string; name: string; phone: string; branchId?: string | null; vars?: Record<string, string>; test?: boolean; testBy?: "team" | "client"; guard?: (c: Q) => Promise<void> }, now = new Date()): Promise<{ campaignId: string; startsNow: boolean }> {
  assertWrite(ctx);
  const phone = toE164IN(o.phone);
  if (!phone) throw new UserError("That is not a valid Indian mobile number. Use 10 digits starting with 6-9, or +91 followed by 10 digits.");
  const name = o.name.trim() || "On-demand contact";
  // Values for {{column}} placeholders, stored on the contact the same way an imported column would be.
  const custom = Object.fromEntries(Object.entries(o.vars ?? {})
    .filter(([k, v]) => /^[a-z_][a-z0-9_]{0,63}$/i.test(k) && !["name", "phone", "contact_name", "business_name"].includes(k) && v.trim())
    .slice(0, 20).map(([k, v]) => [k, v.trim().slice(0, 200)]));
  const dnc = await loadDncSets(db, ctx.tenantId);
  if (dnc.tenant.has(phone) || dnc.global.has(phone)) throw new UserError("This number is on a do-not-contact list, so we cannot call it.");
  // Test calls are paid by the platform, so neither the plan nor the wallet is asked.
  if (!o.test) {
    if (!(await callingEntitled(db, ctx.tenantId, now))) throw new UserError("Your calling plan has expired. Renew it to place calls.");
    if (!canPlaceCall(await getWallet(db, ctx.tenantId))) throw new UserError("Your wallet balance is too low to place a call (minimum ₹5). Top up your wallet and try again.");
  }

  const out = await tx(db, async c => {
    await o.guard?.(c);
    // A test call tries the latest saved version; every other call uses the one that was approved.
    const agent = (await c.query("select id, status, case when $3::boolean then current_version else coalesce(live_version, current_version) end as current_version, branch_id from agents where id=$1 and tenant_id=$2 and product_id=(select id from products where slug='calling')", [o.agentId, ctx.tenantId, !!o.test])).rows[0];
    if (!agent || !branchAllowed(ctx.branchIds, agent.branch_id)) throw new UserError("That agent was not found.");
    // Restricted members: the call's list and campaign live in one of their branches (the agent's, unless they chose another of theirs).
    let branchId: string | null = null;
    if (isRestricted(ctx.branchIds)) {
      const pick = chooseBranch(ctx.branchIds, o.branchId ?? agent.branch_id);
      if ("error" in pick) throw new UserError(pick.error);
      branchId = pick.branchId;
    } else if (o.branchId) {
      if (!(await c.query("select 1 from branches where id=$1 and tenant_id=$2", [o.branchId, ctx.tenantId])).rowCount) throw new UserError("That branch was not found.");
      branchId = o.branchId;
    }
    let list = (await c.query("select id from contact_lists where tenant_id=$1 and name='On-demand calls' and branch_id is not distinct from $2::uuid", [ctx.tenantId, branchId])).rows[0];
    if (!list) list = (await c.query("insert into contact_lists(tenant_id,name,tags,branch_id) values ($1,'On-demand calls','{}',$2) returning id", [ctx.tenantId, branchId])).rows[0];
    const contact = (await c.query(`insert into contacts(tenant_id,list_id,name,phone,custom) values ($1,$2,$3,$4,$5)
      on conflict (list_id, phone) do update set name=excluded.name, custom=excluded.custom returning id`, [ctx.tenantId, list.id, name.slice(0, 200), phone, JSON.stringify(custom)])).rows[0];
    if (o.test) { if (agent.status === "archived") throw new UserError("This agent was removed."); }
    else if (!["active", "draft"].includes(agent.status)) throw new UserError("This agent is paused or archived.");
    else if (ctx.liveOnly && agent.status !== "active") throw new UserError("This agent is not switched on yet. It can be used once it is approved and live.");
    if (!(await c.query("select 1 from agent_versions where agent_id=$1 and version=$2", [agent.id, agent.current_version])).rowCount) throw new UserError("This agent has no saved version yet.");
    const camp = (await c.query(`insert into campaigns(tenant_id,agent_id,agent_version,list_id,branch_id,name,status,days,max_attempts,concurrency,is_test,test_by)
      values ($1,$2,$3,$4,$5,$6,'running','{0,1,2,3,4,5,6}',1,1,$7,$8) returning id`, [ctx.tenantId, agent.id, agent.current_version, list.id, branchId, `${o.test ? "Test call" : "On-demand call"} to ${name}`.slice(0, 120), !!o.test, o.test ? o.testBy ?? "team" : null])).rows[0].id as string;
    await c.query("insert into campaign_contacts(tenant_id,campaign_id,contact_id) values ($1,$2,$3)", [ctx.tenantId, camp, contact.id]);
    await audit(c, ctx, o.test ? "campaign.test_call" : "campaign.on_demand_call", "campaign", camp, { agentVersion: agent.current_version });
    return camp;
  });
  return { campaignId: out, startsNow: isWithinWindow(now, { startHour: 9, endHour: 21, days: [0, 1, 2, 3, 4, 5, 6] }) };
}

/* ---------- inbound numbers ---------- */

export interface NumberRow { id: string; e164: string; provider: string; direction: string; agent_id: string | null; agent_name: string | null }
export async function listPhoneNumbers(db: Q, tenantId: string, branchIds?: BranchIds): Promise<NumberRow[]> {
  const params: unknown[] = [tenantId];
  const bc = branchCond(branchIds, "a.branch_id", params);
  // Restricted members see unassigned numbers and numbers pointed at an agent of their branches.
  return (await db.query(`select p.id, p.e164, p.provider, p.direction, p.agent_id, a.name as agent_name from phone_numbers p left join agents a on a.id=p.agent_id
    where p.tenant_id=$1 and (p.agent_id is null or ${bc}) order by p.e164`, params)).rows;
}

/** Point one of the tenant's own numbers at one of its calling agents (or detach with null). Numbers themselves are provisioned by the platform. */
export async function attachInboundNumber(db: Db, ctx: Ctx, phoneNumberId: string, agentId: string | null): Promise<void> {
  assertWrite(ctx);
  if (agentId) {
    const a = (await db.query("select status, branch_id from agents where id=$1 and tenant_id=$2 and product_id=(select id from products where slug='calling')", [agentId, ctx.tenantId])).rows[0];
    if (!a || !branchAllowed(ctx.branchIds, a.branch_id)) throw new UserError("That agent was not found.");
    if (a.status === "archived") throw new UserError("Archived agents cannot take calls.");
  }
  if (isRestricted(ctx.branchIds)) {
    const cur = (await db.query("select a.branch_id from phone_numbers p left join agents a on a.id=p.agent_id where p.id=$1 and p.tenant_id=$2 and p.agent_id is not null", [phoneNumberId, ctx.tenantId])).rows[0];
    if (cur && !branchAllowed(ctx.branchIds, cur.branch_id)) throw new UserError("That number was not found, or it is outbound-only.");
  }
  const r = await db.query("update phone_numbers set agent_id=$3 where id=$1 and tenant_id=$2 and direction in ('inbound','both')", [phoneNumberId, ctx.tenantId, agentId]);
  if (!r.rowCount) throw new UserError("That number was not found, or it is outbound-only.");
  await audit(db, ctx, "phone_number.attach", "phone_number", phoneNumberId, { agentId });
}
