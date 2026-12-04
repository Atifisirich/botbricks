import type { Queryable } from "./db";
import { addYears } from "./pure";

export interface SubRow {
  id: string; tenant_id: string; product_id: string; pack_id: string; extra_agents: number; starts_at: Date; ends_at: Date;
  auto_renew: boolean; status: string; pending_pack_id: string | null; pending_extra_agents: number | null;
}
export interface PackRow {
  id: string; product_id: string; slug: string; name: string; price_paise: string | number; max_active_agents: number; max_users: number;
  max_concurrent: number; bundled_units: string | number; is_custom: boolean; active: boolean;
}

/** The subscription whose term ends last (the one renewal/expiry logic cares about). */
export async function latestSubscription(q: Queryable, tenantId: string, productId: string): Promise<SubRow | null> {
  const r = await q.query<SubRow>("select * from tenant_subscriptions where tenant_id=$1 and product_id=$2 and status='active' order by ends_at desc, starts_at desc limit 1", [tenantId, productId]);
  return r.rows[0] ?? null;
}
/** The subscription whose term covers `now`. */
export async function coveringSubscription(q: Queryable, tenantId: string, productId: string, now: Date): Promise<SubRow | null> {
  const r = await q.query<SubRow>("select * from tenant_subscriptions where tenant_id=$1 and product_id=$2 and status='active' and starts_at<=$3 and ends_at>$3 order by starts_at desc limit 1", [tenantId, productId, now]);
  return r.rows[0] ?? null;
}
export async function getPack(q: Queryable, packId: string): Promise<PackRow | null> {
  return (await q.query<PackRow>("select * from packs where id=$1", [packId])).rows[0] ?? null;
}
export async function addonPricePaise(q: Queryable, productId: string): Promise<number> {
  const r = await q.query<{ price_paise: string; extra_agents: number }>("select price_paise, extra_agents from pack_addons where product_id=$1 order by price_paise limit 1", [productId]);
  const a = r.rows[0]; return a ? Math.round(Number(a.price_paise) / Math.max(1, a.extra_agents)) : 0;
}

/**
 * Recompute entitlements from subscriptions (call inside the transaction that changed them, and from the daily job).
 * Limits follow the subscription covering `now`; expiry is the end of the last active term; bundled minutes reset
 * only when a new term (subscription id) begins.
 */
export async function syncEntitlement(q: Queryable, tenantId: string, productId: string, now: Date): Promise<void> {
  const cover = await coveringSubscription(q, tenantId, productId, now);
  const last = await latestSubscription(q, tenantId, productId);
  if (!cover || !last) {
    if (last) await q.query("update entitlements set expires_at=$3 where tenant_id=$1 and product_id=$2", [tenantId, productId, last.ends_at]);
    else await q.query("update entitlements set expires_at=$3 where tenant_id=$1 and product_id=$2", [tenantId, productId, now]);
    return;
  }
  const pack = (await getPack(q, cover.pack_id))!;
  await q.query(
    `insert into entitlements(tenant_id,product_id,max_active_agents,max_users,max_concurrent,bundled_remaining,expires_at,subscription_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8)
     on conflict (tenant_id,product_id) do update set
       max_active_agents=excluded.max_active_agents, max_users=excluded.max_users, max_concurrent=excluded.max_concurrent, expires_at=excluded.expires_at,
       bundled_remaining = case when entitlements.subscription_id is distinct from excluded.subscription_id then excluded.bundled_remaining else entitlements.bundled_remaining end,
       subscription_id = excluded.subscription_id`,
    [tenantId, productId, pack.max_active_agents + cover.extra_agents, pack.max_users, pack.max_concurrent, pack.bundled_units, last.ends_at, cover.id]);
}

export async function activateTenant(q: Queryable, tenantId: string): Promise<void> {
  await q.query("update tenants set status='active' where id=$1 and status='expired'", [tenantId]);
}

/** Start a fresh yearly term (new purchase, or renewal after expiry / early renewal chained after the current term). */
export async function startTerm(q: Queryable, i: { tenantId: string; productId: string; packId: string; extraAgents: number; now: Date; chainFrom?: SubRow | null }): Promise<SubRow> {
  const start = i.chainFrom && i.chainFrom.ends_at > i.now ? i.chainFrom.ends_at : i.now;
  const end = addYears(start, 1);
  const r = await q.query<SubRow>(
    "insert into tenant_subscriptions(tenant_id,product_id,pack_id,extra_agents,starts_at,ends_at,status) values ($1,$2,$3,$4,$5,$6,'active') returning *",
    [i.tenantId, i.productId, i.packId, i.extraAgents, start, end]);
  if (i.chainFrom) await q.query("update tenant_subscriptions set pending_pack_id=null, pending_extra_agents=null where id=$1", [i.chainFrom.id]);
  await syncEntitlement(q, i.tenantId, i.productId, i.now);
  await activateTenant(q, i.tenantId);
  return r.rows[0]!;
}

/** Mid-year upgrade: same term, new pack/extras. Bundled minutes grow by the difference between packs. */
export async function applyUpgrade(q: Queryable, i: { tenantId: string; productId: string; packId: string; extraAgents: number; now: Date }): Promise<SubRow | null> {
  const cur = await coveringSubscription(q, i.tenantId, i.productId, i.now);
  if (!cur) return null;
  const [oldPack, newPack] = await Promise.all([getPack(q, cur.pack_id), getPack(q, i.packId)]);
  const delta = Math.max(0, Number(newPack!.bundled_units) - Number(oldPack!.bundled_units));
  await q.query("update tenant_subscriptions set pack_id=$2, extra_agents=$3, pending_pack_id=null, pending_extra_agents=null where id=$1", [cur.id, i.packId, i.extraAgents]);
  await syncEntitlement(q, i.tenantId, i.productId, i.now);
  if (delta > 0) await q.query("update entitlements set bundled_remaining=bundled_remaining+$3 where tenant_id=$1 and product_id=$2", [i.tenantId, i.productId, delta]);
  return (await q.query<SubRow>("select * from tenant_subscriptions where id=$1", [cur.id])).rows[0]!;
}

/** Downgrade (or removing extras) takes effect at renewal: record it on the current term. */
export async function scheduleDowngrade(q: Queryable, tenantId: string, productId: string, packId: string, extraAgents: number, now: Date): Promise<boolean> {
  const cur = await latestSubscription(q, tenantId, productId);
  if (!cur || cur.ends_at <= now) return false;
  await q.query("update tenant_subscriptions set pending_pack_id=$2, pending_extra_agents=$3 where id=$1", [cur.id, packId, extraAgents]);
  return true;
}
export async function cancelScheduledChange(q: Queryable, tenantId: string, productId: string): Promise<void> {
  await q.query("update tenant_subscriptions set pending_pack_id=null, pending_extra_agents=null where tenant_id=$1 and product_id=$2 and status='active'", [tenantId, productId]);
}
