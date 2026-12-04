import type { WidgetConfig } from "@botbricks/core";

/** India has no DST: IST is a fixed UTC+05:30. All dashboard date ranges are calendar days in IST. */
export const IST_OFFSET_MIN = 330;
const MS_PER_DAY = 86_400_000;

export interface DateParts { y: number; m: number; d: number }

export function istParts(date: Date): DateParts {
  const t = new Date(date.getTime() + IST_OFFSET_MIN * 60_000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate() };
}

/** The instant at which the given IST calendar day starts. */
export function istDayStart(p: DateParts): Date {
  return new Date(Date.UTC(p.y, p.m, p.d) - IST_OFFSET_MIN * 60_000);
}

export function istDateString(date: Date): string {
  const p = istParts(date);
  return `${p.y}-${String(p.m + 1).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

export function parseIstDate(s: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) throw new Error(`Invalid date "${s}" (expected YYYY-MM-DD)`);
  const y = Number(m[1]), mo = Number(m[2]) - 1, d = Number(m[3]);
  const probe = new Date(Date.UTC(y, mo, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo || probe.getUTCDate() !== d) throw new Error(`Invalid date "${s}"`);
  return istDayStart({ y, m: mo, d });
}

export interface ResolvedRange { from: Date; to: Date } // [from, to)

export function resolveDateRange(range: WidgetConfig["dateRange"], now: Date = new Date()): ResolvedRange {
  const today = istDayStart(istParts(now));
  const tomorrow = new Date(today.getTime() + MS_PER_DAY);
  switch (range.preset) {
    case "today": return { from: today, to: tomorrow };
    case "7d": return { from: new Date(today.getTime() - 6 * MS_PER_DAY), to: tomorrow };
    case "30d": return { from: new Date(today.getTime() - 29 * MS_PER_DAY), to: tomorrow };
    case "this_month": { const p = istParts(now); return { from: istDayStart({ y: p.y, m: p.m, d: 1 }), to: tomorrow }; }
    case "custom": {
      const from = parseIstDate(range.from ?? ""), toInclusive = parseIstDate(range.to ?? "");
      if (toInclusive < from) throw new Error("Date range end is before start");
      const to = new Date(toInclusive.getTime() + MS_PER_DAY);
      if ((to.getTime() - from.getTime()) / MS_PER_DAY > 366) throw new Error("Date range too long (max 366 days)");
      return { from, to };
    }
  }
}
