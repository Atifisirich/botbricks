import type { Pool } from "pg";
import { closeIdleWhatsAppConversations, whatsappProductOn, type WaDeps } from "./engine";
import { whatsappDispatchTick } from "./campaigns";

export * from "./brain";
export * from "./state";
export * from "./engine";
export * from "./campaigns";

export interface WhatsAppTickResult { idleClosed: number; sent: number; skippedDnc: number; failed: number }
/** WhatsApp part of the scheduler tick: close idle sessions (bill them), then send due campaign templates. Idempotent. */
export async function runWhatsAppTick(pool: Pool, d: WaDeps = {}): Promise<WhatsAppTickResult> {
  // Sessions opened while the product was on are always closed and billed, even if it was switched off since.
  const idleClosed = await closeIdleWhatsAppConversations(pool, d);
  if (!(await whatsappProductOn(pool, d.processEnv))) return { idleClosed, sent: 0, skippedDnc: 0, failed: 0 };
  const r = await whatsappDispatchTick(pool, d);
  return { idleClosed, ...r };
}
