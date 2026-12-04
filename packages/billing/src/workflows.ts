import { chargeUsage } from "@botbricks/core";
import type { Queryable } from "./db";

/**
 * PLACEHOLDER rate card for AI Workflows: NOT a decided price. Integer paise, GST-exclusive like call usage.
 * A tenant or platform `rate_cards` row for the 'workflows' product overrides it (rate_paise = price per send).
 * Only steps that send something outside BotBricks are metered (WhatsApp template, webhook, team email); a call started by a
 * workflow is billed per minute by Calling Agents, and waits/conditions/tags/list moves are free.
 */
export const WORKFLOW_RATE_CARD_PLACEHOLDER = { perSendPaise: 25, isPlaceholder: true } as const;

export interface WorkflowMeterInput { tenantId: string; runId: string; sends: number }
export interface WorkflowMeterResult { metered: boolean; billedUnits: number; bundledUsed: number; amountPaise: number }

/**
 * Meter one finished workflow run into usage_records (unit 'message', one row per run, unique on workflow_run_id) and deduct the
 * wallet. Idempotent: a repeat call for the same run writes nothing. Bundled units on a 'workflows' entitlement are used first.
 * Call inside the caller's transaction (`db` = PoolClient) so the run status and the charge commit together.
 */
export async function meterWorkflowRun(db: Queryable, m: WorkflowMeterInput): Promise<WorkflowMeterResult> {
  const none = { metered: false, billedUnits: 0, bundledUsed: 0, amountPaise: 0 };
  if (m.sends <= 0) return none;
  const product = (await db.query("select id from products where slug='workflows'")).rows[0] as { id: string } | undefined;
  if (!product) return none;
  const rc = (await db.query(`select rate_paise from rate_cards where product_id=$2 and (tenant_id=$1 or tenant_id is null) order by (tenant_id is not null) desc limit 1`, [m.tenantId, product.id])).rows[0];
  const rate = rc ? Number(rc.rate_paise) : WORKFLOW_RATE_CARD_PLACEHOLDER.perSendPaise;
  const ent = (await db.query("select bundled_remaining from entitlements where tenant_id=$1 and product_id=$2 for update", [m.tenantId, product.id])).rows[0];
  const ch = chargeUsage(m.sends, Number(ent?.bundled_remaining ?? 0), rate);
  const ins = await db.query(`insert into usage_records(tenant_id,product_id,workflow_run_id,unit,billed_units,bundled_used,amount_paise,provider)
     values ($1,$2,$3,'message',$4,$5,$6,'workflows') on conflict (workflow_run_id, product_id) where workflow_run_id is not null do nothing returning id`,
    [m.tenantId, product.id, m.runId, ch.billedMinutes, ch.bundledUsed, ch.amountPaise]);
  if (!ins.rowCount) return none;
  if (ch.bundledUsed > 0) await db.query("update entitlements set bundled_remaining=bundled_remaining-$3 where tenant_id=$1 and product_id=$2", [m.tenantId, product.id, ch.bundledUsed]);
  if (ch.amountPaise > 0) {
    const w = await db.query("update wallets set balance_paise=balance_paise-$2 where tenant_id=$1 returning balance_paise", [m.tenantId, ch.amountPaise]);
    await db.query(`insert into wallet_transactions(tenant_id,amount_paise,kind,ref_type,ref_id,balance_after_paise) values ($1,$2,'usage','workflow_run',$3,$4) on conflict do nothing`,
      [m.tenantId, -ch.amountPaise, m.runId, w.rows[0]?.balance_paise ?? null]);
  }
  return { metered: true, billedUnits: ch.billedMinutes, bundledUsed: ch.bundledUsed, amountPaise: ch.amountPaise };
}
