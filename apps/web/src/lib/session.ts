/**
 * Current user/tenant from real Supabase Auth. Every page and server action must obtain tenant scope ONLY from here,
 * never from request input. Interface kept from the placeholder: getSession() / requireWrite() / Session.
 *
 * - Unauthenticated -> redirect /login. Signed in without a business -> /onboarding.
 * - Active tenant = cookie `bb_tenant` if it matches a membership, else the first membership.
 * - A super admin can impersonate a tenant (cookie `bb_impersonate`); every mutating request made while impersonating is audited
 *   with impersonating_admin_id.
 */
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { pool } from "@/lib/db";
import { NIL_TENANT, writeAudit, type Role } from "@/lib/auth/common";
import { loadSession, parseAdminEmails, writeBlockReason, type AuthUser, type Session } from "@/lib/auth/identity";
import { currentUser, supabaseConfigured } from "@/lib/auth/user";

export type { Role } from "@/lib/auth/common";
export type { Session, TenantRef, Impersonation } from "@/lib/auth/identity";
export const TENANT_COOKIE = "bb_tenant";
export const IMPERSONATE_COOKIE = "bb_impersonate";
export const PREVIEW_COOKIE = "bb_preview";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Local-dev fallback ONLY when Supabase is not configured and never in production. */
function demoSession(): Session | null {
  const tenantId = process.env.DEMO_TENANT_ID;
  if (!tenantId || supabaseConfigured() || process.env.NODE_ENV === "production") return null;
  return { userId: process.env.DEMO_USER_ID ?? "00000000-0000-0000-0000-000000000001", email: "demo@localhost", tenantId, role: (process.env.DEMO_ROLE as Role) ?? "tenant_admin",
    isPlatformAdmin: false, isTeam: process.env.DEMO_TEAM !== "0", branchIds: [], tenantName: "Demo", tenantStatus: "active", hasTenant: true, tenants: [] };
}

interface Resolved { user: AuthUser | null; session: Session | null }
const resolve = cache(async (): Promise<Resolved> => {
  const demo = demoSession();
  // DEMO_ADMIN=1 lets the owner screens be tried locally: the demo user then loads like a real one (it must be in platform_admins).
  const demoOwner = !!demo && process.env.DEMO_ADMIN === "1";
  if (demo && !demoOwner) return { user: { id: demo.userId, email: demo.email, emailConfirmed: true }, session: demo };
  const user = demo ? { id: demo.userId, email: demo.email, emailConfirmed: true } : await currentUser();
  if (!user) return { user: null, session: null };
  const jar = await cookies();
  const session = await loadSession(pool, user, {
    cookieTenant: jar.get(TENANT_COOKIE)?.value, impersonateTenant: jar.get(IMPERSONATE_COOKIE)?.value, preview: jar.get(PREVIEW_COOKIE)?.value === "1", adminEmails: parseAdminEmails(process.env.PLATFORM_ADMIN_EMAILS),
  });
  if (session?.impersonation) {
    const h = await headers(); const method = (h.get("x-bb-method") ?? "GET").toUpperCase();
    if (MUTATING.has(method)) {
      await writeAudit(pool, { userId: user.id, tenantId: session.tenantId, impersonatingAdminId: user.id }, "impersonation.request", "request", null,
        { method, path: h.get("x-bb-path") ?? null, server_action: h.get("next-action") ? true : false });
    }
  }
  return { user, session };
});

/** The session if there is one, else null. Never redirects (login pages, the impersonation banner). */
export async function getOptionalSession(): Promise<Session | null> { return (await resolve()).session; }
/** The verified user even when they have no business yet (onboarding). */
export async function getOptionalUser(): Promise<AuthUser | null> { return (await resolve()).user; }

export async function getSession(): Promise<Session> {
  const { user, session } = await resolve();
  if (!user) redirect("/login");
  if (!session) redirect("/onboarding");
  if (session.hasTenant && session.tenantStatus === "suspended" && !session.impersonation && !session.isTeam) redirect("/account-suspended");
  // A teammate working inside a business never sees its money, its people or its keys.
  if (session.impersonation && !session.isPlatformAdmin && !session.preview?.owner) {
    const path = (await headers()).get("x-bb-path") ?? "";
    if (under(path, OWNER_ONLY_PATHS)) redirect(session.preview ? "/" : "/studio");
  }
  // The team works from the admin platform. A business's screens open only after choosing the business.
  if (session.isTeam && !session.impersonation) {
    const h = await Promise.resolve().then(() => headers()).catch(() => null);   // no request (a script or a test): nothing to redirect
    if (h && (h.get("x-bb-method") ?? "GET") === "GET" && under(h.get("x-bb-path") ?? "", BUSINESS_PATHS)) redirect("/studio");
  }
  return session;
}
const under = (path: string, roots: string[]) => roots.some(p => path === p || path.startsWith(p + "/"));
const OWNER_ONLY_PATHS = ["/billing", "/team", "/data-privacy", "/settings"];
const BUSINESS_PATHS = ["/agents", "/campaigns", "/contacts", "/results", "/dashboards", "/billing", "/whatsapp", "/workflows", "/gbp"];

/** Studio pages: the platform owner and their teammates. */
export async function requireTeamSession(): Promise<Session> {
  const s = await getSession();
  if (!s.isTeam) redirect("/");
  return s;
}

/** Super-admin pages. Non-admins are sent home; tenantId may be the nil UUID (admin with no business). */
export async function requirePlatformAdminSession(): Promise<Session> {
  const s = await getSession();
  if (!s.isPlatformAdmin) redirect("/");
  return s;
}

export function requireWrite(s: Session) {
  const why = writeBlockReason(s);
  if (why) throw new Error(why);
}
export { NIL_TENANT };
