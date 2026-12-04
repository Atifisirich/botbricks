import type { Pool } from "pg";
import { UserError } from "../campaigns/common";

export interface SellerInput { business_name: string; address: string; gstin: string; state_code: string; support_email: string }

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Validate the seller (platform) details printed on GST invoices. Empty GSTIN/email are allowed while unregistered. */
export function parseSellerInput(f: { get(k: string): unknown }): SellerInput {
  const s = (k: string) => String(f.get(k) ?? "").trim();
  const v: SellerInput = { business_name: s("business_name"), address: s("address"), gstin: s("gstin").toUpperCase(), state_code: s("state_code"), support_email: s("support_email") };
  if (!v.business_name || v.business_name.length > 120) throw new UserError("Enter the seller's legal business name (up to 120 characters).");
  if (v.address.length > 400) throw new UserError("The address is too long (max 400 characters).");
  if (v.gstin && !GSTIN_RE.test(v.gstin)) throw new UserError("That GSTIN does not look right. It has 15 characters, for example 36ABCDE1234F1Z5.");
  if (!/^[0-9]{2}$/.test(v.state_code)) throw new UserError("State code must be two digits, for example 36 for Telangana.");
  if (v.gstin && v.gstin.slice(0, 2) !== v.state_code) throw new UserError("The first two digits of the GSTIN must match the state code.");
  if (v.support_email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.support_email)) throw new UserError("Enter a valid support email.");
  return v;
}

/** Merge into platform_settings 'billing' (keeps every other key, e.g. GST rate and top-up limits) and audit it. */
export async function saveSellerSettings(db: Pool, actorId: string, v: SellerInput): Promise<void> {
  const c = await db.connect();
  try {
    await c.query("begin");
    await c.query(`insert into platform_settings(key,value) values ('billing',$1::jsonb)
      on conflict (key) do update set value = platform_settings.value || excluded.value, updated_at=now()`, [JSON.stringify(v)]);
    await c.query("insert into audit_logs(tenant_id,actor_id,action,target_type,target_id,meta) values (null,$1,'platform.billing_settings_updated','platform_settings','billing',$2)", [actorId, JSON.stringify({ gstin: v.gstin, state_code: v.state_code })]);
    await c.query("commit");
  } catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }
}
