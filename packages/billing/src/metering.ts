/**
 * Per-conversation metering for chat channels (WhatsApp; later GBP / web chat): unit 'conversation'.
 *
 * Charge = conversations x rate_paise + template messages x message_rate_paise, with bundled conversation units (entitlements.
 * bundled_remaining) used first. One usage_records row per conversation (unique (conversation_id, product_id)), so re-running is
 * a no-op: the wallet and bundle are only touched when the usage row is new. Money in integer paise.
 */
import type { Queryable } from "./db";

export interface ChatRate { ratePaise: number; messageRatePaise: number; source: "tenant" | "platform" | "default" }
/** Used only when no rate card exists at all. Placeholder like the seeded card; the owner sets real prices. */
export const DEFAULT_CHAT_RATE: ChatRate = { ratePaise: 100, messageRatePaise: 100, source: "default" };

export interface ChatUsageInput { conversations: number; templateMessages: number; bundledRemaining: number; rate: Pick<ChatRate, "ratePaise" | "messageRatePaise"> }
export interface ChatCharge { billedUnits: number; bundledUsed: number; amountPaise: number }

/** Pure: bundled units cover conversations first; template messages are always charged at the message rate. */
export function chatCharge(i: ChatUsageInput): ChatCharge {
  const units = Math.max(0, Math.floor(i.conversations));
  const bundledUsed = Math.min(units, Math.max(0, Math.floor(i.bundledRemaining)));
  const amountPaise = (units - bundledUsed) * Math.max(0, Math.round(i.rate.ratePaise)) + Math.max(0, Math.floor(i.templateMessages)) * Math.max(0, Math.round(i.rate.messageRatePaise));
  return { billedUnits: units, bundledUsed, amountPaise };
}

/** Tenant rate card for the product, else the platform card (tenant_id null), else DEFAULT_CHAT_RATE. */
export async function chatRate(db: Queryable, tenantId: string, productId: string): Promise<ChatRate> {
  const r = (await db.query(`select rate_paise, coalesce(message_rate_paise,0) as message_rate_paise, tenant_id from rate_cards where product_id=$2 and (tenant_id=$1 or tenant_id is null)
    order by (tenant_id is not null) desc, (pack_id is null) desc limit 1`, [tenantId, productId])).rows[0];
  if (!r) return DEFAULT_CHAT_RATE;
  return { ratePaise: Number(r.rate_paise), messageRatePaise: Number(r.message_rate_paise), source: r.tenant_id ? "tenant" : "platform" };
}

export interface ChatMeterInput { tenantId: string; productId: string; conversationId: string; templateMessages: number; rawSeconds: number; provider: string; providerCostPaise?: number; connected: boolean }
export interface ChatMeterResult { recorded: boolean; amountPaise: number; bundledUsed: number }

/**
 * Record one conversation's usage and deduct the wallet, inside the caller's transaction (pass a PoolClient that has begun).
 * Not connected (we never reached the person, e.g. every send failed) = nothing billed, but the usage row is still written (0 paise).
 */
export async function meterChatConversation(tx: Queryable, m: ChatMeterInput): Promise<ChatMeterResult> {
  const rate = await chatRate(tx, m.tenantId, m.productId);
  const ent = (await tx.query("select bundled_remaining from entitlements where tenant_id=$1 and product_id=$2 for update", [m.tenantId, m.productId])).rows[0];
  const ch = m.connected ? chatCharge({ conversations: 1, templateMessages: m.templateMessages, bundledRemaining: Number(ent?.bundled_remaining ?? 0), rate }) : { billedUnits: 0, bundledUsed: 0, amountPaise: 0 };
  const ins = await tx.query(`insert into usage_records(tenant_id,product_id,conversation_id,unit,raw_seconds,billed_units,bundled_used,amount_paise,provider_cost_paise,provider)
     values ($1,$2,$3,'conversation',$4,$5,$6,$7,$8,$9) on conflict (conversation_id, product_id) do nothing returning id`,
    [m.tenantId, m.productId, m.conversationId, Math.max(0, Math.round(m.rawSeconds)), ch.billedUnits, ch.bundledUsed, ch.amountPaise, m.providerCostPaise ?? 0, m.provider]);
  if (!ins.rowCount) return { recorded: false, amountPaise: 0, bundledUsed: 0 };
  if (ch.bundledUsed > 0) await tx.query("update entitlements set bundled_remaining=bundled_remaining-$3 where tenant_id=$1 and product_id=$2", [m.tenantId, m.productId, ch.bundledUsed]);
  if (ch.amountPaise > 0) {
    const w = await tx.query("update wallets set balance_paise=balance_paise-$2 where tenant_id=$1 returning balance_paise", [m.tenantId, ch.amountPaise]);
    await tx.query(`insert into wallet_transactions(tenant_id,amount_paise,kind,ref_type,ref_id,balance_after_paise) values ($1,$2,'usage','conversation',$3,$4) on conflict do nothing`,
      [m.tenantId, -ch.amountPaise, m.conversationId, w.rows[0]?.balance_paise ?? null]);
  }
  return { recorded: true, amountPaise: ch.amountPaise, bundledUsed: ch.bundledUsed };
}
