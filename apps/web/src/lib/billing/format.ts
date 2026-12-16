export { formatInr } from "@botbricks/billing";
export const dateIst = (d: Date) => d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
export const dateTimeIst = (d: Date) => d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
/** First instant of an IST month/day from 'YYYY-MM' or 'YYYY-MM-DD' (invalid => null). */
export function parseIstDate(s: string | undefined | null, endOfDay = false): Date | null {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00+05:30`); if (Number.isNaN(d.getTime())) return null;
  return endOfDay ? new Date(d.getTime() + 86_400_000) : d;
}
export const KIND_LABEL: Record<string, string> = { topup: "Wallet top-up", usage: "Usage", refund: "Refund", adjustment: "Adjustment", pack: "Pack", upgrade: "Upgrade", renewal: "Renewal", other: "Other" };

/** Wallet amounts shown as credits: 1 credit = Rs 1. */
export const formatCredits = (paise: number) => `${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })} credits`;
