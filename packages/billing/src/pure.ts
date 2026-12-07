import { computeGst, financialYear, prorateUpgrade, type Gst } from "@botbricks/core";

const DAY = 86_400_000;
const IST_OFFSET_MS = 330 * 60_000;

/** Indian FY label for an instant, using IST calendar (a payment at 00:30 IST on 1 April belongs to the new FY). */
export const financialYearIst = (d: Date) => financialYear(new Date(d.getTime() + IST_OFFSET_MS));

export const addYears = (d: Date, n: number) => { const x = new Date(d); x.setUTCFullYear(x.getUTCFullYear() + n); return x; };
export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);

/** Exact INR string for paise with Indian grouping; one shared implementation lives in @botbricks/core. */
export { formatInr } from "@botbricks/core";
/** Plain decimal rupees for CSV ("1234.50"). */
export const paiseToDecimal = (paise: number) => `${paise < 0 ? "-" : ""}${Math.floor(Math.abs(paise) / 100)}.${String(Math.abs(paise) % 100).padStart(2, "0")}`;

/** GST on a taxable amount. State codes: missing buyer state => treated as seller state (intra-state; place of supply default). */
export function gstFor(taxablePaise: number, sellerState: string, buyerState: string | null | undefined, ratePct = 18): Gst {
  // core types the rate as the literal 0.18 (PLATFORM as const); the math accepts any fraction.
  return computeGst(taxablePaise, sellerState, buyerState || sellerState, (ratePct / 100) as 0.18);
}

// ---------- plan changes ----------
/**
 * Phone numbers on a plan. The pack includes `included` landlines. A tenant adds `extraLandlines`, and `mobiles`;
 * each mobile first takes the place of an included landline, so it costs (mobile - landline) until the included ones run out.
 */
export interface NumberPlan { included: number; extraLandlines: number; mobiles: number }
export interface NumberPrices { landlinePaise: number; mobilePaise: number }
export const numbersPricePaise = (n: NumberPlan, p: NumberPrices) =>
  n.extraLandlines * p.landlinePaise + n.mobiles * p.mobilePaise - Math.min(n.included, n.mobiles) * p.landlinePaise;
/** How many numbers of each type the plan allows. */
export const numberAllowance = (n: NumberPlan) => ({ landlines: n.extraLandlines + Math.max(0, n.included - n.mobiles), mobiles: n.mobiles });

export interface PlanPricing {
  packPricePaise: number; extraAgents: number; addonPricePaise: number;
  numbers?: NumberPlan; numberPrices?: NumberPrices;
}
export const planPricePaise = (p: PlanPricing) =>
  p.packPricePaise + p.extraAgents * p.addonPricePaise + (p.numbers && p.numberPrices ? numbersPricePaise(p.numbers, p.numberPrices) : 0);

export interface CurrentPlan {
  packId: string; extraAgents: number; extraLandlines?: number; mobileNumbers?: number; pricePaise: number; startsAt: Date; endsAt: Date;
  pendingPackId?: string | null; pendingExtraAgents?: number | null;
}
export interface TargetPlan { packId: string; extraAgents: number; extraLandlines?: number; mobileNumbers?: number; pricePaise: number }
export type PlanChange =
  | { kind: "new"; payPaise: number }
  | { kind: "renew"; payPaise: number }
  | { kind: "upgrade"; payPaise: number }
  | { kind: "downgrade"; payPaise: 0 }          // scheduled for renewal, nothing to pay
  | { kind: "none"; reason: string };

/** Renewal can be bought once within this many days of expiry (or after expiry). */
export const RENEWAL_WINDOW_DAYS = 30;

/**
 * Decide what a purchase means. Same plan => renewal (only inside the renewal window or after expiry);
 * dearer plan => pro-rated upgrade for the remaining term; cheaper plan => downgrade at renewal.
 */
export function planChange(current: CurrentPlan | null, target: TargetPlan, now: Date): PlanChange {
  if (!current) return { kind: "new", payPaise: target.pricePaise };
  const expired = current.endsAt <= now;
  if (expired) return { kind: "new", payPaise: target.pricePaise };
  const same = current.packId === target.packId && current.extraAgents === target.extraAgents
    && (current.extraLandlines ?? 0) === (target.extraLandlines ?? 0) && (current.mobileNumbers ?? 0) === (target.mobileNumbers ?? 0);
  if (same) {
    const left = current.endsAt.getTime() - now.getTime();
    if (left > RENEWAL_WINDOW_DAYS * DAY) return { kind: "none", reason: "Your plan is active. Renewal opens 30 days before expiry." };
    return { kind: "renew", payPaise: target.pricePaise };
  }
  if (target.pricePaise > current.pricePaise) {
    return { kind: "upgrade", payPaise: prorateUpgrade(current.pricePaise, target.pricePaise, now, current.startsAt, current.endsAt) };
  }
  return { kind: "downgrade", payPaise: 0 };
}

// ---------- renewal reminders / expiry ----------
export type Access = "active" | "grace" | "locked";
/** active until ends_at; then read-only grace (agents paused) for graceDays; then locked. */
export function accessState(endsAt: Date, now: Date, graceDays: number): Access {
  if (now < endsAt) return "active";
  return now.getTime() < endsAt.getTime() + graceDays * DAY ? "grace" : "locked";
}
export const graceEndsAt = (endsAt: Date, graceDays: number) => addDays(endsAt, graceDays);
export const daysLeft = (endsAt: Date, now: Date) => Math.ceil((endsAt.getTime() - now.getTime()) / DAY);

/**
 * Which reminder (30/15/7 by default) to send now. Only the most urgent due window is sent; larger windows that
 * were missed (e.g. job was down) are returned in `skipped` so they can be recorded and never fire later.
 */
export function dueReminder(endsAt: Date, now: Date, sentDays: number[], windows: number[] = [30, 15, 7]): { send: number | null; skipped: number[] } {
  if (now >= endsAt) return { send: null, skipped: [] };
  const due = [...windows].sort((a, b) => b - a).filter(w => now.getTime() >= endsAt.getTime() - w * DAY && !sentDays.includes(w));
  if (!due.length) return { send: null, skipped: [] };
  const send = due[due.length - 1]!;
  return { send, skipped: due.filter(w => w !== send) };
}
