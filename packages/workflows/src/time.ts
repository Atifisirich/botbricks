import { PLATFORM } from "@botbricks/config";
import { isWithinWindow } from "@botbricks/core";
import type { Trigger, WaitStep } from "./definition";

/** All workflow clock times are IST (UTC+5:30, no daylight saving). */
const IST_MS = 330 * 60000;
const DAY_MS = 86400000;

/** IST calendar parts of an instant. */
export function istDay(d: Date): { y: number; m: number; d: number; dow: number; minutes: number } {
  const t = new Date(d.getTime() + IST_MS);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate(), dow: t.getUTCDay(), minutes: t.getUTCHours() * 60 + t.getUTCMinutes() };
}
/** The instant at which the IST clock shows hh:mm on the IST date of `day`, shifted by `addDays`. */
export function istAt(day: Date, hhmm: string, addDays = 0): Date {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  const p = istDay(day);
  return new Date(Date.UTC(p.y, p.m, p.d + addDays, h, m) - IST_MS);
}

/** When a wait step started at `from` ends. */
export function waitUntil(step: Pick<WaitStep, "mode" | "amount" | "unit" | "time">, from: Date): Date {
  if (step.mode === "for") {
    const unitMs = { minutes: 60000, hours: 3600000, days: DAY_MS }[step.unit ?? "minutes"];
    return new Date(from.getTime() + (step.amount ?? 0) * unitMs);
  }
  const time = step.time ?? "09:00";
  if (step.mode === "next_day_at") return istAt(from, time, 1);
  const today = istAt(from, time, 0);
  return today.getTime() > from.getTime() ? today : istAt(from, time, 1);
}

/**
 * Most recent schedule slot at or before `now` (IST), or null when the trigger is not a schedule.
 * The runner enqueues one run per slot (dedupe key `schedule:<slot ISO>`), so a late or repeated tick still fires once.
 */
export function latestScheduleSlot(t: Trigger, now: Date): Date | null {
  if (t.type !== "schedule") return null;
  for (let back = 0; back <= 7; back++) {
    const slot = istAt(now, t.time, -back);
    if (slot.getTime() > now.getTime()) continue;
    if (t.frequency === "daily" || t.days.includes(istDay(slot).dow)) return slot;
  }
  return null;
}

/** The legal outbound calling window, every day (campaign days are a separate, narrower choice). */
export const CALL_WINDOW = { startHour: PLATFORM.hardWindow.startHour, endHour: PLATFORM.hardWindow.endHour, days: [0, 1, 2, 3, 4, 5, 6] };
const pad = (n: number) => String(n).padStart(2, "0");
/** `now` if a call may be placed now (9 am to 9 pm IST), else the next opening of the window. */
export function nextCallingWindowStart(now: Date): Date {
  if (isWithinWindow(now, CALL_WINDOW)) return now;
  const open = `${pad(CALL_WINDOW.startHour)}:00`;
  const today = istAt(now, open, 0);
  return today.getTime() > now.getTime() ? today : istAt(now, open, 1);
}

/** Start of the IST day containing `now` (for "runs today"). */
export const istMidnight = (now: Date): Date => istAt(now, "00:00", 0);

export function formatIst(d: Date): string {
  return d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: true }) + " IST";
}
