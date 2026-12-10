import { clampWindow, type CallWindow } from "./calling-window";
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

const IST_MS = 330 * 60000;
/** The IST calendar day and the moment for an IST hour:minute on it. */
const istDay = (d: Date) => { const t = new Date(d.getTime() + IST_MS); return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate() }; };
const atIst = (day: { y: number; m: number; d: number }, hour: number, minute = 0) => new Date(Date.UTC(day.y, day.m, day.d, hour, minute) - IST_MS);
const PARTS: [RegExp, number][] = [
  [/\b(morning|subah|udayam|podduna|poddunna|ఉదయం|पोद्दुन|सुबह)\b/i, 10],
  [/\b(afternoon|noon|lunch|dopahar|madhyaanam|madhyahnam|మధ్యాహ్నం|दोपहर)\b/i, 14],
  [/\b(evening|shaam|sham|saayantram|sayantram|saayankalam|సాయంత్రం|शाम)\b/i, 18],
  [/\b(night|raat|raatri|ratri|రాత్రి|रात)\b/i, 20],
];
/**
 * When to call back, from what the person said ("after 6", "5:30 pm", "tomorrow morning", "in one hour", "saayantram").
 * The time is in IST and moved into the calling window (and onto a calling day). Null when no time can be read: the team decides.
 */
export function callbackAt(text: string | null | undefined, now: Date, window: CallWindow): Date | null {
  const t = (text ?? "").toLowerCase().replace(/\./g, ":");
  if (!t.trim()) return null;
  const w = clampWindow(window);
  let when: Date | null = null;
  const later = t.match(/\b(?:in|after)\s+(\d+|one|an?|half an?|two|three)\s*(minutes?|mins?|hours?|hrs?|ghante?|gante)\b/);
  if (later) {
    const n = later[1]!.startsWith("half") ? 0.5 : ({ one: 1, a: 1, an: 1, two: 2, three: 3 } as Record<string, number>)[later[1]!] ?? Number(later[1]);
    when = new Date(now.getTime() + n * (/^m/.test(later[2]!) ? 60000 : 3600000));
  } else {
    const tomorrow = /\b(tomorrow|tmrw|repu|kal|రేపు|कल)\b/.test(t);
    const clock = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a m|p m)?\b/);
    const part = PARTS.find(([re]) => re.test(t))?.[1];
    let hour: number | undefined, minute = 0;
    if (clock && Number(clock[1]) >= 1 && Number(clock[1]) <= 23) {
      hour = Number(clock[1]); minute = Number(clock[2] ?? 0);
      const pm = clock[3]?.replace(" ", "") === "pm" || (part !== undefined && part >= 14);
      const am = clock[3]?.replace(" ", "") === "am" || part === 10;
      if (pm && hour < 12) hour += 12;
      else if (!am && hour <= 8) hour += 12; // "call at 6" on a school call means the evening
    } else if (part !== undefined) hour = part;
    else if (tomorrow) hour = 11;
    if (hour === undefined) return null;
    let day = istDay(now);
    when = atIst(day, hour, minute);
    if (tomorrow) { when = new Date(when.getTime() + 86400000); }
    else if (when.getTime() <= now.getTime() + 10 * 60000) {
      // Already past today: the same time tomorrow (or now, for "evening" asked during the evening).
      when = part !== undefined && !clock && when.getTime() + 3 * 3600000 > now.getTime() ? new Date(now.getTime() + 30 * 60000) : new Date(when.getTime() + 86400000);
    }
    day = istDay(when);
  }
  // Into the calling window, on a calling day.
  for (let i = 0; i < 8 && when; i++) {
    const t2 = new Date(when.getTime() + IST_MS), mins = t2.getUTCHours() * 60 + t2.getUTCMinutes(), dow = t2.getUTCDay(), day = istDay(when);
    if (!w.days.includes(dow) || mins >= w.endHour * 60) { when = atIst(istDay(new Date(when.getTime() + 86400000)), w.startHour); continue; }
    if (mins < w.startHour * 60) { when = atIst(day, w.startHour); continue; }
    break;
  }
  return when;
}
