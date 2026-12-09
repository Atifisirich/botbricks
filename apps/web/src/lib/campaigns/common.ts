import type { Pool, PoolClient } from "pg";

/** Anything we can run SQL on. Pages pass the shared pool; tests pass their own pool. */
export type Db = Pool;
export type Q = Pool | PoolClient;
export type Role = "tenant_admin" | "agent_manager" | "viewer";
/** Tenant scope. Always built from the session on the server — never from request input. */
export interface Ctx { tenantId: string; userId: string; role: Role; /** Set from the session for expired subscriptions: reads only. */ readOnly?: boolean; /** Set for everyone outside the platform team: only agents that are switched on may be used. */ liveOnly?: boolean; /** Platform team: may build. */ team?: boolean; /** memberships.branch_ids from the session; empty/undefined = all branches. */ branchIds?: string[] }

/** An error whose message is safe and meant to be shown to the user as-is. */
export class UserError extends Error {
  constructor(message: string) { super(message); this.name = "UserError"; }
}
export const userMessage = (e: unknown): string =>
  e instanceof UserError ? e.message : "Something went wrong on our side. Please try again; if it keeps happening, contact support.";

export function assertWrite(ctx: Ctx) {
  if (ctx.role === "viewer") throw new UserError("Your role is read-only. Ask a tenant admin or agent manager to do this.");
  if (ctx.readOnly) throw new UserError("Your subscription has expired, so your account is read-only until it is renewed.");
}
export function assertAdmin(ctx: Ctx) {
  if (ctx.role !== "tenant_admin") throw new UserError("Only a tenant admin can do this.");
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown): s is string => typeof s === "string" && UUID.test(s);

export async function audit(db: Q, ctx: Ctx, action: string, targetType: string, targetId: string | null, meta: Record<string, unknown> = {}) {
  await db.query("insert into audit_logs(tenant_id,actor_id,action,target_type,target_id,meta) values ($1,$2,$3,$4,$5,$6)",
    [ctx.tenantId, ctx.userId, action, targetType, targetId, JSON.stringify(meta)]);
}

/** Run fn inside a transaction on a dedicated connection. */
export async function tx<T>(db: Db, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await db.connect();
  try { await c.query("begin"); const r = await fn(c); await c.query("commit"); return r; }
  catch (e) { await c.query("rollback").catch(() => {}); throw e; }
  finally { c.release(); }
}

export const num = (n: number | string | bigint | null | undefined) => Number(n ?? 0);
