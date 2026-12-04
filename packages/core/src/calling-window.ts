import { PLATFORM } from "@botbricks/config";

const IST_OFFSET_MIN = 330;
export function istParts(d: Date) {
  const t = new Date(d.getTime() + IST_OFFSET_MIN * 60000);
  return { hour: t.getUTCHours(), minute: t.getUTCMinutes(), dow: t.getUTCDay() }; // dow 0=Sun
}
export interface CallWindow { startHour: number; endHour: number; days: number[] }
/** Tenant window may only narrow the hard 9–21 IST window. */
export function clampWindow(w: CallWindow): CallWindow {
  return { ...w, startHour: Math.max(w.startHour, PLATFORM.hardWindow.startHour), endHour: Math.min(w.endHour, PLATFORM.hardWindow.endHour) };
}
export function isWithinWindow(now: Date, w: CallWindow): boolean {
  const c = clampWindow(w);
  const p = istParts(now);
  const mins = p.hour * 60 + p.minute;
  return c.days.includes(p.dow) && mins >= c.startHour * 60 && mins < c.endHour * 60;
}
