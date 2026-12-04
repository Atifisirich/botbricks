export interface CampaignDemand { campaignId: string; tenantId: string; pending: number; tenantCap: number }
export interface SchedulerState { activeByTenant: Record<string, number>; activeTotal: number }

/**
 * Fair slot allocation: round-robin across tenants first, then across each tenant's campaigns,
 * respecting per-tenant caps and the global provider limit. Returns campaignId -> calls to place.
 */
export function allocateSlots(demands: CampaignDemand[], state: SchedulerState, globalLimit: number): Record<string, number> {
  const out: Record<string, number> = {};
  let free = globalLimit - state.activeTotal;
  const tenantFree: Record<string, number> = {};
  const byTenant = new Map<string, CampaignDemand[]>();
  for (const d of demands) {
    tenantFree[d.tenantId] = Math.max(0, d.tenantCap - (state.activeByTenant[d.tenantId] ?? 0));
    (byTenant.get(d.tenantId) ?? byTenant.set(d.tenantId, []).get(d.tenantId)!).push({ ...d });
    out[d.campaignId] = 0;
  }
  const idx: Record<string, number> = {};
  let progress = true;
  while (free > 0 && progress) {
    progress = false;
    for (const [tenant, camps] of byTenant) {
      if (free <= 0) break;
      if ((tenantFree[tenant] ?? 0) <= 0) continue;
      for (let n = 0; n < camps.length; n++) {
        const i = ((idx[tenant] ?? 0) + n) % camps.length;
        const c = camps[i]!;
        if (c.pending > 0) {
          c.pending--; out[c.campaignId] = (out[c.campaignId] ?? 0) + 1;
          tenantFree[tenant] = (tenantFree[tenant] ?? 0) - 1; free--; progress = true;
          idx[tenant] = (i + 1) % camps.length;
          break;
        }
      }
    }
  }
  return out;
}

export interface RetryRule { maxAttempts: number; gapMinutes: number; retryOutcomes: string[] }
export function nextRetryAt(attempts: number, outcome: string, rule: RetryRule, now: Date): Date | null {
  if (attempts >= rule.maxAttempts || !rule.retryOutcomes.includes(outcome)) return null;
  return new Date(now.getTime() + rule.gapMinutes * 60000);
}
