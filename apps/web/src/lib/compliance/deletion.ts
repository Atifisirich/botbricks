import type { Pool } from "pg";
import { UserError, assertAdmin, audit, tx, type Ctx } from "../campaigns/common";

type Q = Pick<Pool, "query">;
export type DeletionState = { state: "none" } | { state: "pending"; requestedAt: Date; requestedBy: string | null; reason: string | null } | { state: "cancelled" | "purged"; at: Date };

const ACTIONS = ["tenant.deletion_requested", "tenant.deletion_cancelled", "tenant.purged"];

/** Current state of the delete-my-data request, derived from the append-only audit log (latest relevant entry wins). */
export async function deletionState(db: Q, tenantId: string): Promise<DeletionState> {
  const r = (await db.query("select action, actor_id, meta, created_at from audit_logs where tenant_id=$1 and action = any($2) order by created_at desc, id desc limit 1", [tenantId, ACTIONS])).rows[0];
  if (!r) return { state: "none" };
  if (r.action === "tenant.deletion_requested") return { state: "pending", requestedAt: new Date(r.created_at), requestedBy: r.actor_id, reason: r.meta?.reason ?? null };
  return { state: r.action === "tenant.purged" ? "purged" : "cancelled", at: new Date(r.created_at) };
}

/**
 * Soft request only: nothing is deleted. A super admin reviews it and runs the purge (see purge.ts).
 * The tenant admin must type the business name to confirm.
 */
export async function requestDeletion(db: Pool, ctx: Ctx, input: { confirmName: string; reason?: string }): Promise<void> {
  assertAdmin(ctx);
  await tx(db, async c => {
    const t = (await c.query("select name from tenants where id=$1 for update", [ctx.tenantId])).rows[0];
    if (!t) throw new UserError("We could not find your account.");
    if (input.confirmName.trim().toLowerCase() !== String(t.name).trim().toLowerCase()) throw new UserError("The name you typed does not match your business name. Nothing was requested.");
    if ((await deletionState(c, ctx.tenantId)).state === "pending") throw new UserError("A deletion request is already pending.");
    await audit(c, ctx, "tenant.deletion_requested", "tenant", ctx.tenantId, { reason: (input.reason ?? "").trim().slice(0, 500) || null });
  });
}

export async function cancelDeletion(db: Pool, ctx: Ctx): Promise<void> {
  assertAdmin(ctx);
  await tx(db, async c => {
    await c.query("select 1 from tenants where id=$1 for update", [ctx.tenantId]);
    if ((await deletionState(c, ctx.tenantId)).state !== "pending") throw new UserError("There is no pending request to cancel.");
    await audit(c, ctx, "tenant.deletion_cancelled", "tenant", ctx.tenantId);
  });
}
