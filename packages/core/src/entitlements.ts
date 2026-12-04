export interface Entitlement { maxActiveAgents: number; maxUsers: number; maxConcurrentCalls: number; expiresAt: Date | null }
export function canActivateAgent(e: Entitlement, activeCount: number, now = new Date()): { ok: boolean; reason?: string } {
  if (e.expiresAt && e.expiresAt <= now) return { ok: false, reason: "Subscription expired" };
  if (activeCount >= e.maxActiveAgents) return { ok: false, reason: `Pack allows ${e.maxActiveAgents} active agent(s). Pause one or upgrade.` };
  return { ok: true };
}
export function canAddUser(e: Entitlement, userCount: number) {
  return userCount < e.maxUsers ? { ok: true } : { ok: false, reason: `Pack allows ${e.maxUsers} user(s).` };
}
export const campaignConcurrencyCap = (e: Entitlement, globalLimit: number) => Math.min(e.maxConcurrentCalls, globalLimit);
