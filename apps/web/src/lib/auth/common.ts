import type { Pool, PoolClient } from "pg";

/** Anything we can run SQL on (shared pool in the app, a test pool in tests). */
export type Q = Pool | PoolClient;
export type Role = "tenant_admin" | "agent_manager" | "viewer";
export const ROLES: readonly Role[] = ["tenant_admin", "agent_manager", "viewer"];
export const NIL_TENANT = "00000000-0000-0000-0000-000000000000";

/** An error whose message is safe to show to the user as-is. */
export class UserError extends Error {
  constructor(message: string) { super(message); this.name = "UserError"; }
}
export const userMessage = (e: unknown): string =>
  e instanceof UserError ? e.message : "Something went wrong on our side. Please try again; if it keeps happening, contact support.";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown): s is string => typeof s === "string" && UUID.test(s);
export const isRole = (s: unknown): s is Role => typeof s === "string" && (ROLES as readonly string[]).includes(s);
export const normEmail = (s: string) => s.trim().toLowerCase();
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Run fn in a transaction on a dedicated connection. */
export async function tx<T>(db: Pool, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await db.connect();
  try { await c.query("begin"); const r = await fn(c); await c.query("commit"); return r; }
  catch (e) { await c.query("rollback").catch(() => {}); throw e; }
  finally { c.release(); }
}

/** Who is acting. `impersonatingAdminId` is set whenever a super admin is acting inside a tenant. */
export interface Actor { userId: string; tenantId: string | null; impersonatingAdminId?: string | null }

export async function writeAudit(q: Q, a: Actor, action: string, targetType: string | null, targetId: string | null, meta: Record<string, unknown> = {}) {
  await q.query("insert into audit_logs(tenant_id,actor_id,impersonating_admin_id,action,target_type,target_id,meta) values ($1,$2,$3,$4,$5,$6,$7)",
    [a.tenantId, a.userId, a.impersonatingAdminId ?? null, action, targetType, targetId, JSON.stringify(meta)]);
}

export function assertAdmin(role: Role) { if (role !== "tenant_admin") throw new UserError("Only a tenant admin can do this."); }

/** GST state codes (first two digits of a GSTIN). */
export const GST_STATES: Record<string, string> = {
  "01": "Jammu & Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana", "07": "Delhi",
  "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur",
  "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh",
  "23": "Madhya Pradesh", "24": "Gujarat", "26": "Dadra & Nagar Haveli and Daman & Diu", "27": "Maharashtra", "29": "Karnataka", "30": "Goa",
  "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman & Nicobar Islands", "36": "Telangana",
  "37": "Andhra Pradesh", "38": "Ladakh", "97": "Other Territory",
};
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Validates state (+ optional GSTIN) and returns clean values. A GSTIN's state prefix must agree with the chosen state. */
export function cleanTaxIdentity(stateCode: string, gstin?: string | null): { stateCode: string; gstin: string | null } {
  const sc = String(stateCode ?? "").trim();
  if (!GST_STATES[sc]) throw new UserError("Choose a valid state.");
  const g = (gstin ?? "").trim().toUpperCase();
  if (!g) return { stateCode: sc, gstin: null };
  if (!GSTIN_RE.test(g)) throw new UserError("That GSTIN does not look right. It has 15 characters, e.g. 36ABCDE1234F1Z5.");
  if (g.slice(0, 2) !== sc) throw new UserError(`The GSTIN starts with ${g.slice(0, 2)} (${GST_STATES[g.slice(0, 2)] ?? "unknown state"}), which does not match the state you chose.`);
  return { stateCode: sc, gstin: g };
}
export function cleanName(s: unknown, what: string, max = 120): string {
  const v = String(s ?? "").trim().replace(/\s+/g, " ");
  if (v.length < 2) throw new UserError(`${what} is required.`);
  if (v.length > max) throw new UserError(`${what} is too long.`);
  return v;
}
export const optText = (s: unknown, max = 500): string | null => { const v = String(s ?? "").trim(); return v ? v.slice(0, max) : null; };
