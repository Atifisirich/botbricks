import { PLATFORM } from "@botbricks/config";
import { billedMinutes, clampWindow } from "@botbricks/core";

export const HARD_WINDOW = PLATFORM.hardWindow;
export const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export const RETRY_OUTCOME_OPTIONS = [
  { value: "no_answer", label: "No answer" },
  { value: "busy", label: "Busy" },
  { value: "voicemail", label: "Voicemail" },
  { value: "failed", label: "Call failed" },
] as const;

export interface WindowInput { startHour: number; endHour: number; days: number[] }

/**
 * A campaign may only narrow the platform's 9:00-21:00 IST window. Returns plain-English problems; empty = valid.
 * (The database has the same CHECK, and the dispatcher clamps again at call time.)
 */
export function validateWindow(w: WindowInput): string[] {
  const errs: string[] = [];
  if (!Number.isInteger(w.startHour) || !Number.isInteger(w.endHour)) errs.push("Calling hours must be whole hours.");
  else {
    if (w.startHour < HARD_WINDOW.startHour || w.endHour > HARD_WINDOW.endHour)
      errs.push(`Calls can only be placed between ${HARD_WINDOW.startHour}:00 AM and ${HARD_WINDOW.endHour - 12}:00 PM IST. You can narrow this window but not widen it.`);
    if (w.startHour >= w.endHour) errs.push("The calling window must end after it starts.");
  }
  if (!w.days.length) errs.push("Pick at least one day of the week.");
  if (w.days.some(d => !Number.isInteger(d) || d < 0 || d > 6)) errs.push("Days of the week are invalid.");
  return errs;
}

/** Force a window into the allowed range (used as a safety net, not for user input). */
export function clampCampaignWindow(w: WindowInput): WindowInput {
  const c = clampWindow(w);
  const ok = c.endHour > c.startHour;
  return { startHour: ok ? c.startHour : HARD_WINDOW.startHour, endHour: ok ? c.endHour : HARD_WINDOW.endHour, days: [...new Set(c.days)].sort() };
}

/** Requested concurrency vs the tenant's pack limit. */
export function checkConcurrency(requested: number, packMax: number): { ok: boolean; value: number; message?: string } {
  if (!Number.isInteger(requested) || requested < 1) return { ok: false, value: 1, message: "Concurrency must be at least 1." };
  if (requested > packMax) return { ok: false, value: packMax, message: `Your pack allows at most ${packMax} simultaneous call${packMax === 1 ? "" : "s"}. Lower the concurrency or upgrade your pack.` };
  return { ok: true, value: requested };
}

export const DEFAULT_RATE_PAISE = Math.round(PLATFORM.defaultPerMinuteRateInr * 100);

export interface CostEstimate {
  contacts: number; expectedMinutes: number; billedMinutesEach: number; ratePaise: number;
  /** excludes GST — this is what is deducted from the wallet */
  totalPaise: number; gstPaise: number; totalInclGstPaise: number;
  balancePaise: number; balanceAfterPaise: number; shortfallPaise: number; sufficient: boolean;
}
/**
 * contacts x expected minutes x per-minute rate. Expected call length is rounded up to the billing pulse like a real call.
 * Wallet deductions are GST-exclusive; GST is added when the wallet is topped up/invoiced, so we show both.
 */
export function estimateCost(o: { contacts: number; expectedMinutes: number; ratePaise: number; balancePaise: number; pulseSeconds?: number }): CostEstimate {
  const contacts = Math.max(0, Math.floor(o.contacts));
  const billedEach = billedMinutes(Math.max(0, o.expectedMinutes) * 60, true, { pulseSeconds: o.pulseSeconds });
  const totalPaise = Math.round(contacts * billedEach * o.ratePaise);
  const gstPaise = Math.round(totalPaise * PLATFORM.gstRate);
  const balanceAfter = o.balancePaise - totalPaise;
  return { contacts, expectedMinutes: o.expectedMinutes, billedMinutesEach: billedEach, ratePaise: o.ratePaise, totalPaise, gstPaise, totalInclGstPaise: totalPaise + gstPaise,
    balancePaise: o.balancePaise, balanceAfterPaise: balanceAfter, shortfallPaise: Math.max(0, -balanceAfter), sufficient: balanceAfter >= 0 };
}

export const formatInr = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const GST_EXCL = "excl. GST";
