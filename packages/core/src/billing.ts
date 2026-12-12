import { PLATFORM } from "@botbricks/config";

/** Money is handled in integer paise to avoid float drift. */
export const inrToPaise = (inr: number) => Math.round(inr * 100);

export interface PulseOpts { pulseSeconds?: number; chargeUnanswered?: boolean }
/** Billed minutes: round UP to pulses. Unanswered/failed => 0 unless configured. */
export function billedMinutes(durationSec: number, connected: boolean, o: PulseOpts = {}): number {
  const pulse = o.pulseSeconds ?? PLATFORM.pulseSeconds;
  if (!connected && !o.chargeUnanswered) return 0;
  if (durationSec <= 0) return 0;
  return (Math.ceil(durationSec / pulse) * pulse) / 60;
}

export interface RateOpts { ratePaise: number; floorPaise: number }
export function effectiveRate(r: RateOpts): { ratePaise: number; belowFloor: boolean } {
  return { ratePaise: r.ratePaise, belowFloor: r.ratePaise < r.floorPaise };
}

export interface UsageCharge { billedMinutes: number; bundledUsed: number; chargedMinutes: number; amountPaise: number }
/** Apply bundled minutes first, then charge the remainder. */
export function chargeUsage(billed: number, bundledRemaining: number, ratePaise: number): UsageCharge {
  const bundledUsed = Math.min(billed, Math.max(0, bundledRemaining));
  const chargedMinutes = billed - bundledUsed;
  return { billedMinutes: billed, bundledUsed, chargedMinutes, amountPaise: Math.round(chargedMinutes * ratePaise) };
}

/** A business's price for short answered calls: under `seconds`, the call costs `paise` instead of its per-minute charge. */
export interface ShortCallRule { seconds: number; paise: number }
/** The charge for one call once the short-call price is applied. Never more than the normal charge; free stays free. */
export function applyShortCall(amountPaise: number, durationSec: number, connected: boolean, rule: ShortCallRule | null | undefined): number {
  if (!rule || !connected || amountPaise <= 0 || durationSec <= 0 || durationSec >= rule.seconds) return amountPaise;
  return Math.min(amountPaise, Math.max(0, Math.round(rule.paise)));
}

export interface Wallet { balancePaise: number; creditLimitPaise: number }
/** Minimum spendable balance (balance + credit limit) needed to START a call or campaign: PLATFORM.minPerMinuteFloorInr (Rs 5), the lowest per-minute rate. */
export const MIN_BALANCE_TO_CALL_PAISE = inrToPaise(PLATFORM.minPerMinuteFloorInr);
export function canPlaceCall(w: Wallet, floorPaise: number = MIN_BALANCE_TO_CALL_PAISE): boolean {
  return w.balancePaise + w.creditLimitPaise >= floorPaise && w.balancePaise + w.creditLimitPaise > 0;
}
export function deductWallet(w: Wallet, amountPaise: number): Wallet {
  if (amountPaise < 0) throw new Error("negative deduction");
  // Running calls finish: balance may dip below zero; new calls blocked by canPlaceCall.
  return { ...w, balancePaise: w.balancePaise - amountPaise };
}
export function isLowBalance(w: Wallet, thresholdPaise: number) { return w.balancePaise <= thresholdPaise; }

/** Pro-rated upgrade for remaining days of a yearly term. */
export function prorateUpgrade(oldPricePaise: number, newPricePaise: number, now: Date, termStart: Date, termEnd: Date): number {
  if (newPricePaise <= oldPricePaise) return 0;
  const total = termEnd.getTime() - termStart.getTime();
  const remaining = Math.max(0, Math.min(total, termEnd.getTime() - now.getTime()));
  return Math.round(((newPricePaise - oldPricePaise) * remaining) / total);
}

export interface Gst { taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; totalPaise: number }
/** Intra-state (same state code) => CGST+SGST 9%+9%; otherwise IGST 18%. */
export function computeGst(taxablePaise: number, sellerState: string, buyerState: string, rate = PLATFORM.gstRate): Gst {
  const tax = Math.round(taxablePaise * rate);
  if (sellerState === buyerState) {
    const cgst = Math.floor(tax / 2);
    const sgst = tax - cgst;
    return { taxablePaise, cgstPaise: cgst, sgstPaise: sgst, igstPaise: 0, totalPaise: taxablePaise + tax };
  }
  return { taxablePaise, cgstPaise: 0, sgstPaise: 0, igstPaise: tax, totalPaise: taxablePaise + tax };
}

/** Indian financial year label, e.g. 2026-27, and sequential invoice number. */
export function financialYear(d: Date): string {
  const y = d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
}
export const invoiceNumber = (fy: string, seq: number) => `BB/${fy}/${String(seq).padStart(5, "0")}`;
