import type { Q, Role } from "./common";
import { NIL_TENANT, isUuid } from "./common";

/** The verified Supabase user (from the JWT via supabase.auth.getUser()). */
export interface AuthUser { id: string; email: string; emailConfirmed: boolean; fullName?: string | null; metadata?: Record<string, unknown> }
export interface TenantRef { id: string; name: string; role: Role; status: string }
export interface Impersonation { adminId: string; tenantId: string; tenantName: string }
export interface Session {
  userId: string; email: string; tenantId: string; role: Role; isPlatformAdmin: boolean;
  /** May build agents, workflows and dashboards: the platform owner and their teammates. */
  isTeam: boolean;
  /** Empty = all branches. Otherwise the user only sees these branches. */
  branchIds: string[];
  tenantName: string; tenantStatus: string;
  /** False only for a super admin who belongs to no tenant (tenantId is then the nil UUID; reads return nothing). */
  hasTenant: boolean;
  /** Every tenant this user belongs to (tenant switcher). */
  tenants: TenantRef[];
  impersonation?: Impersonation;
  /** Someone on the team looking at a business exactly as it sees itself. Nothing can be changed. */
  preview?: { owner: boolean };
}

export const parseAdminEmails = (v: string | undefined): string[] => (v ?? "").split(/[,\s;]+/).map(s => s.trim().toLowerCase()).filter(Boolean);

export interface LoadOpts { cookieTenant?: string | null; impersonateTenant?: string | null; preview?: boolean; adminEmails?: string[] }

/**
 * Resolve everything about the signed-in user from the database. Returns null when the user has no tenant and is not
 * a platform admin (caller sends them to onboarding). Never trusts request input for scope: the tenant cookie is only
 * honoured when it matches one of the user's memberships; the impersonation cookie only for platform admins.
 */
export async function loadSession(db: Q, user: AuthUser, opts: LoadOpts = {}): Promise<Session | null> {
  let isAdmin = (await db.query("select 1 from platform_admins where user_id=$1", [user.id])).rowCount! > 0;
  // First super admin is seeded from PLATFORM_ADMIN_EMAILS, only for a confirmed email so nobody can claim it by signing up.
  if (!isAdmin && user.emailConfirmed && user.email && (opts.adminEmails ?? []).includes(user.email.toLowerCase())) {
    await db.query("insert into platform_admins(user_id) values ($1) on conflict do nothing", [user.id]);
    isAdmin = true;
  }
  const isTeam = isAdmin || (user.emailConfirmed && !!user.email && (await db.query("select 1 from team_members where email=$1", [user.email.toLowerCase()])).rowCount! > 0);
  const rows = (await db.query(
    `select t.id, t.name, t.status, m.role, m.branch_ids from memberships m join tenants t on t.id=m.tenant_id
      where m.user_id=$1 order by t.created_at, t.id`, [user.id])).rows as { id: string; name: string; status: string; role: Role; branch_ids: string[] }[];
  const tenants: TenantRef[] = rows.map(r => ({ id: r.id, name: r.name, role: r.role, status: r.status }));
  const base = { userId: user.id, email: user.email, isPlatformAdmin: isAdmin, isTeam, tenants };

  if (isTeam && isUuid(opts.impersonateTenant)) {
    const t = (await db.query("select id,name,status from tenants where id=$1", [opts.impersonateTenant])).rows[0] as { id: string; name: string; status: string } | undefined;
    if (t) {
      const inside = { ...base, tenantId: t.id, tenantName: t.name, tenantStatus: t.status, role: "tenant_admin" as Role, branchIds: [] as string[], hasTenant: true,
        impersonation: { adminId: user.id, tenantId: t.id, tenantName: t.name } };
      // Looking only: every team and owner right is dropped, and the role cannot write.
      return opts.preview ? { ...inside, role: "viewer", isTeam: false, isPlatformAdmin: false, preview: { owner: isAdmin } } : inside;
    }
  }
  if (rows.length) {
    const pick = rows.find(r => r.id === opts.cookieTenant) ?? rows[0]!;
    return { ...base, tenantId: pick.id, tenantName: pick.name, tenantStatus: pick.status, role: pick.role, branchIds: pick.branch_ids ?? [], hasTenant: true };
  }
  if (isTeam) return { ...base, tenantId: NIL_TENANT, tenantName: "", tenantStatus: "active", role: "viewer", branchIds: [], hasTenant: false };
  return null;
}

/** Writes are blocked for viewers and for expired subscriptions (read-only until renewed). */
export function writeBlockReason(s: Pick<Session, "role" | "tenantStatus" | "hasTenant">): string | null {
  if (s.role === "viewer") return "Read-only role";
  if (!s.hasTenant) return "No tenant selected";
  if (s.tenantStatus === "expired") return "Subscription expired: read-only until renewed";
  return null;
}
