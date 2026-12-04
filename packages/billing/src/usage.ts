import { chargeUsage } from "@botbricks/core";
import type { Queryable } from "./db";

/**
 * Generic per-unit metering for non-minute products (GBP replies/posts, later WhatsApp conversations): one usage_records row,
 * bundled units from the entitlement first, then a wallet deduction at the product's rate card (tenant card beats the platform card).
 * Call it INSIDE the caller's transaction. Idempotency:
 *  - with a conversationId: usage_records(conversation_id, product_id) is unique, so a repeat inserts nothing and charges nothing;
 *  - without one (e.g. a post): the caller must lock its own row and only meter once (store the returned usageRecordId).
 * The wallet transaction is keyed (kind 'usage', refType, refId), also unique.
 */
export interface UnitMeterInput {
  tenantId: string; productId: string; conversationId: string | null; unit: "conversation" | "message";
  units: number; provider: string | null; refType: string; refId: string; fallbackRatePaise: number;
}
export interface UnitMeterResult { metered: boolean; usageRecordId: string | null; billedUnits: number; bundledUsed: number; amountPaise: number; ratePaise: number }

export async function productRatePaise(q: Queryable, tenantId: string, productId: string, fallbackRatePaise: number): Promise<number> {
  const rc = (await q.query(`select rate_paise from rate_cards where product_id=$2 and (tenant_id=$1 or tenant_id is null)
    order by (tenant_id is not null) desc limit 1`, [tenantId, productId])).rows[0];
  return rc ? Number(rc.rate_paise) : fallbackRatePaise;
}

export async function meterUnits(c: Queryable, i: UnitMeterInput): Promise<UnitMeterResult> {
  if (!Number.isInteger(i.units) || i.units <= 0) throw new Error("units must be a positive integer");
  const ratePaise = await productRatePaise(c, i.tenantId, i.productId, i.fallbackRatePaise);
  const ent = (await c.query("select bundled_remaining from entitlements where tenant_id=$1 and product_id=$2 for update", [i.tenantId, i.productId])).rows[0];
  const ch = chargeUsage(i.units, Math.floor(Number(ent?.bundled_remaining ?? 0)), ratePaise);
  const ins = await c.query(`insert into usage_records(tenant_id,product_id,conversation_id,unit,raw_seconds,billed_units,bundled_used,amount_paise,provider_cost_paise,provider)
     values ($1,$2,$3,$4,0,$5,$6,$7,0,$8) on conflict (conversation_id, product_id) do nothing returning id`,
    [i.tenantId, i.productId, i.conversationId, i.unit, ch.billedMinutes, ch.bundledUsed, ch.amountPaise, i.provider]);
  const id = ins.rows[0]?.id as string | undefined;
  if (!id) return { metered: false, usageRecordId: null, billedUnits: 0, bundledUsed: 0, amountPaise: 0, ratePaise };
  if (ch.bundledUsed > 0) await c.query("update entitlements set bundled_remaining=bundled_remaining-$3 where tenant_id=$1 and product_id=$2", [i.tenantId, i.productId, ch.bundledUsed]);
  if (ch.amountPaise > 0) {
    const w = await c.query("update wallets set balance_paise=balance_paise-$2 where tenant_id=$1 returning balance_paise", [i.tenantId, ch.amountPaise]);
    await c.query(`insert into wallet_transactions(tenant_id,amount_paise,kind,ref_type,ref_id,balance_after_paise) values ($1,$2,'usage',$3,$4,$5) on conflict do nothing`,
      [i.tenantId, -ch.amountPaise, i.refType, i.refId, w.rows[0]?.balance_paise ?? null]);
  }
  return { metered: true, usageRecordId: id, billedUnits: ch.billedMinutes, bundledUsed: ch.bundledUsed, amountPaise: ch.amountPaise, ratePaise };
}
