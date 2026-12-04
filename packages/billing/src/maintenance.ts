import { isLowBalance } from "@botbricks/core";
import { withTx, type Db, type Queryable } from "./db";
import { accessState, dueReminder, type Access } from "./pure";
import { loadSettings } from "./settings";
import { syncEntitlement } from "./subscriptions";

export interface ReminderCandidate { subscriptionId: string; tenantId: string; tenantName: string; billingEmail: string | null; productId: string; productName: string; endsAt: Date; daysBefore: number; skipped: number[] }

/**
 * Subscriptions (latest term per tenant+product, not already renewed) that should get a reminder now.
 * Only the most urgent due window is returned; missed larger windows are in `skipped` for markReminderSent.
 */
export async function selectRenewalReminders(q: Queryable, now: Date, windows?: number[]): Promise<ReminderCandidate[]> {
  const w = windows ?? (await loadSettings(q)).reminderDays;
  const maxDays = Math.max(...w);
  const r = await q.query<any>(
    `select * from (
       select distinct on (s.tenant_id, s.product_id) s.id, s.tenant_id, s.product_id, s.ends_at, t.name as tenant_name, t.billing_email, p.name as product_name,
              coalesce((select array_agg(days_before) from renewal_reminders rr where rr.subscription_id = s.id), '{}') as sent
         from tenant_subscriptions s join tenants t on t.id=s.tenant_id join products p on p.id=s.product_id
        where s.status='active' order by s.tenant_id, s.product_id, s.ends_at desc) x
     where x.ends_at > $1 and x.ends_at <= $1::timestamptz + make_interval(days => $2)`, [now, maxDays]);
  const out: ReminderCandidate[] = [];
  for (const row of r.rows) {
    const d = dueReminder(new Date(row.ends_at), now, row.sent as number[], w);
    if (d.send !== null) out.push({ subscriptionId: row.id, tenantId: row.tenant_id, tenantName: row.tenant_name, billingEmail: row.billing_email, productId: row.product_id, productName: row.product_name, endsAt: new Date(row.ends_at), daysBefore: d.send, skipped: d.skipped });
  }
  return out;
}
/** Record a reminder as sent (and the skipped larger windows) so the job never repeats it. Idempotent. */
export async function markReminderSent(q: Queryable, c: Pick<ReminderCandidate, "subscriptionId" | "tenantId" | "daysBefore" | "skipped">, now: Date): Promise<void> {
  for (const days of [c.daysBefore, ...c.skipped]) {
    await q.query("insert into renewal_reminders(tenant_id,subscription_id,days_before,sent_at) values ($1,$2,$3,$4) on conflict do nothing", [c.tenantId, c.subscriptionId, days, now]);
  }
}

export interface ExpiryResult { subscriptionId: string; tenantId: string; productId: string; agentsPaused: number }
/**
 * Expire ended terms that were not renewed: entitlement expires, the product's active agents are paused, and the tenant
 * is marked expired when nothing else covers it. Data stays readable: see accessState (read-only grace window).
 */
export async function expireSubscriptions(db: Db, now: Date): Promise<ExpiryResult[]> {
  return withTx(db, async (c) => {
    // Superseded old terms: just close them.
    await c.query(
      `update tenant_subscriptions s set status='expired' where s.status='active' and s.ends_at<=$1
         and exists (select 1 from tenant_subscriptions n where n.tenant_id=s.tenant_id and n.product_id=s.product_id and n.status='active' and n.ends_at>$1)`, [now]);
    const lapsed = await c.query<{ id: string; tenant_id: string; product_id: string; ends_at: Date }>(
      "update tenant_subscriptions set status='expired' where status='active' and ends_at<=$1 returning id, tenant_id, product_id, ends_at", [now]);
    const out: ExpiryResult[] = [];
    for (const s of lapsed.rows) {
      await c.query("update entitlements set expires_at=$3 where tenant_id=$1 and product_id=$2 and (expires_at is null or expires_at>$3)", [s.tenant_id, s.product_id, s.ends_at]);
      const paused = await c.query("update agents set status='paused' where tenant_id=$1 and product_id=$2 and status='active'", [s.tenant_id, s.product_id]);
      const still = await c.query("select 1 from tenant_subscriptions where tenant_id=$1 and status='active' and starts_at<=$2 and ends_at>$2 limit 1", [s.tenant_id, now]);
      if (!still.rowCount) await c.query("update tenants set status='expired' where id=$1 and status='active'", [s.tenant_id]);
      out.push({ subscriptionId: s.id, tenantId: s.tenant_id, productId: s.product_id, agentsPaused: paused.rowCount ?? 0 });
    }
    // Terms that began today (early renewals / scheduled downgrades) take over entitlements.
    const due = await c.query<{ tenant_id: string; product_id: string }>("select distinct tenant_id, product_id from tenant_subscriptions where status='active' and starts_at<=$1 and ends_at>$1", [now]);
    for (const s of due.rows) await syncEntitlement(c, s.tenant_id, s.product_id, now);
    return out;
  });
}

/** What the tenant may do now: full access, read-only grace (agents paused), or locked. 'none' when it never bought a pack. */
export async function tenantAccess(q: Queryable, tenantId: string, now: Date): Promise<Access | "none"> {
  const graceDays = (await loadSettings(q)).graceDays;
  const r = await q.query<{ ends: Date }>("select max(ends_at) as ends from tenant_subscriptions where tenant_id=$1 and status in ('active','expired')", [tenantId]);
  const ends = r.rows[0]?.ends; if (!ends) return "none";
  return accessState(new Date(ends), now, graceDays);
}

// ---------- low balance ----------
export interface LowBalanceCandidate { tenantId: string; tenantName: string; billingEmail: string | null; balancePaise: number; thresholdPaise: number; cycleRef: string }
/** Tenants at/below their threshold that have not been alerted since their last top-up. Alert once per top-up cycle. */
export async function selectLowBalanceAlerts(q: Queryable): Promise<LowBalanceCandidate[]> {
  const r = await q.query<any>(
    `select w.tenant_id, t.name, t.billing_email, w.balance_paise, w.low_threshold_paise,
            coalesce((select id::text from wallet_transactions x where x.tenant_id=w.tenant_id and x.kind='topup' order by x.created_at desc, x.id desc limit 1), 'initial') as cycle_ref
       from wallets w join tenants t on t.id=w.tenant_id where t.status<>'suspended'`);
  const out: LowBalanceCandidate[] = [];
  for (const row of r.rows) {
    if (!isLowBalance({ balancePaise: Number(row.balance_paise), creditLimitPaise: 0 }, Number(row.low_threshold_paise))) continue;
    const sent = await q.query("select 1 from low_balance_alerts where tenant_id=$1 and cycle_ref=$2", [row.tenant_id, row.cycle_ref]);
    if (sent.rowCount) continue;
    out.push({ tenantId: row.tenant_id, tenantName: row.name, billingEmail: row.billing_email, balancePaise: Number(row.balance_paise), thresholdPaise: Number(row.low_threshold_paise), cycleRef: row.cycle_ref });
  }
  return out;
}
export async function markLowBalanceAlerted(q: Queryable, c: LowBalanceCandidate, now: Date): Promise<void> {
  await q.query("insert into low_balance_alerts(tenant_id,cycle_ref,balance_paise,sent_at) values ($1,$2,$3,$4) on conflict do nothing", [c.tenantId, c.cycleRef, c.balancePaise, now]);
}
