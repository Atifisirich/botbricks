export interface Entitlement { maxActiveAgents: number; maxUsers: number; maxConcurrentCalls: number; expiresAt: Date | null }
/** Every business gets this many users (the owner included) and this many agents (drafts included), whatever its pack. */
export const SEATS_PER_BUSINESS = 3;
export const AGENT_SLOTS = 3;
export function canActivateAgent(e: Entitlement, activeCount: number, now = new Date()): { ok: boolean; reason?: string } {
  if (e.expiresAt && e.expiresAt <= now) return { ok: false, reason: "Subscription expired" };
  if (activeCount >= e.maxActiveAgents) return { ok: false, reason: `Pack allows ${e.maxActiveAgents} active agent(s). Pause one or upgrade.` };
  return { ok: true };
}
export function canAddUser(e: Entitlement, userCount: number) {
  return userCount < e.maxUsers ? { ok: true } : { ok: false, reason: `Your business can have ${e.maxUsers} user(s).` };
}
/** platform_settings key holding the call limit the super admin set for one business; without it the pack's limit applies. */
export const concurrencyKey = (tenantId: string) => `concurrency:${tenantId}`;
/** SQL for a business's call limit. `tenant` and `pack` are column expressions, never user input. */
export const callLimitSql = (tenant: string, pack: string) =>
  `coalesce((select (value #>> '{}')::int from platform_settings where key = 'concurrency:' || ${tenant}), ${pack})`;
export const campaignConcurrencyCap = (e: Entitlement, globalLimit: number) => Math.min(e.maxConcurrentCalls, globalLimit);
