import { gbpEventSink } from "@botbricks/jobs";
import { loadGate, type GbpCtx, type GbpDeps } from "@botbricks/gbp";
import { pool } from "@/lib/db";
import { productBySlug } from "@/lib/products";
import { UserError, type Ctx } from "@/lib/campaigns/common";

/** Google Business Profile wiring for the web app. Tenant scope always comes from the session Ctx (requireCtx). */
export const toGbpCtx = (c: Ctx): GbpCtx => ({ tenantId: c.tenantId, userId: c.userId, role: c.role, branchIds: c.branchIds, readOnly: c.readOnly });
/** Events go to the durable webhook queue (gbp.review.received, conversation.completed, gbp.post.published). */
export const gbpDeps = (): GbpDeps => ({ events: gbpEventSink(pool), log: o => console.log(JSON.stringify(o)) });

/** Is GBP visible to this tenant? (product launched or GBP_ENABLED=on) AND entitled. Never throws: a DB problem just hides it. */
export async function gbpAccess(tenantId: string): Promise<{ enabled: boolean; entitled: boolean; ok: boolean }> {
  // The static tile in lib/products.ts counts as "launched" too, so flipping either the DB row or the tile turns GBP on.
  const env = productBySlug("gbp")?.launched ? { ...process.env, GBP_ENABLED: "on" } : process.env;
  try { return await loadGate(pool, tenantId, env, new Date()); } catch { return { enabled: false, entitled: false, ok: false }; }
}

export const STAR = (n: number | null) => (n ? "★".repeat(n) + "☆".repeat(5 - n) : "No rating");
export const REVIEW_STATUS_LABEL: Record<string, string> = {
  new: "Waiting for a draft", draft: "Waiting for approval", published: "Reply published", failed: "Publishing failed", replied_externally: "Answered on Google", skipped: "No reply needed",
};
export const POST_STATUS_LABEL: Record<string, string> = { draft: "Waiting for approval", approved: "Scheduled", published: "Published", failed: "Failed", cancelled: "Cancelled" };
export const GBP_NONCE_COOKIE = "bb_gbp_oauth";

/** Google API / auth / key errors carry safe, useful messages: surface them through guarded() instead of the generic one. */
export async function friendly<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); }
  catch (e) { if (e instanceof Error && (e.name === "GbpApiError" || e.name === "GbpAuthRevokedError" || e.name === "TokenKeyError")) throw new UserError(e.message); throw e; }
}
