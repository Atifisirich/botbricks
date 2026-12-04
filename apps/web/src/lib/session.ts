/**
 * Current user/tenant. PLACEHOLDER until Supabase Auth lands: reads DEMO_TENANT_ID / DEMO_USER_ID / DEMO_ROLE from env.
 * Every page and server action must obtain tenant scope ONLY from here, never from request input.
 */
export type Role = "tenant_admin" | "agent_manager" | "viewer";
export interface Session { userId: string; tenantId: string; role: Role; isPlatformAdmin: boolean }
export async function getSession(): Promise<Session> {
  const tenantId = process.env.DEMO_TENANT_ID; if (!tenantId) throw new Error("DEMO_TENANT_ID not set (auth not wired yet)");
  return { userId: process.env.DEMO_USER_ID ?? "00000000-0000-0000-0000-000000000001", tenantId, role: (process.env.DEMO_ROLE as Role) ?? "tenant_admin", isPlatformAdmin: false };
}
export function requireWrite(s: Session) { if (s.role === "viewer") throw new Error("Read-only role"); }
