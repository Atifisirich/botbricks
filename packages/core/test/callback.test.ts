import { describe, expect, it } from "vitest";
import { callbackAt } from "../src";

// Thursday 10 Dec 2026, 5:30 pm IST. Calls Monday to Saturday, 9 am to 9 pm.
const now = new Date("2026-12-10T12:00:00Z");
const win = { startHour: 9, endHour: 21, days: [1, 2, 3, 4, 5, 6] };
const ist = (s: string) => new Date(`${s}+05:30`).toISOString();
const at = (text: string, when = now) => callbackAt(text, when, win)?.toISOString() ?? null;

describe("calling back at the time asked", () => {
  it("reads clock times, evening first for a bare hour", () => {
    expect(at("after 6")).toBe(ist("2026-12-10T18:00:00"));
    expect(at("6:30 pm")).toBe(ist("2026-12-10T18:30:00"));
    expect(at("5 pm")).toBe(ist("2026-12-11T17:00:00")); // already past today
    expect(at("tomorrow 11 am")).toBe(ist("2026-12-11T11:00:00"));
  });
  it("reads parts of the day, in English, Telugu and Hindi", () => {
    expect(at("evening")).toBe(ist("2026-12-10T18:00:00"));
    expect(at("saayantram")).toBe(ist("2026-12-10T18:00:00"));
    expect(at("tomorrow morning")).toBe(ist("2026-12-11T10:00:00"));
    expect(at("kal subah")).toBe(ist("2026-12-11T10:00:00"));
    expect(at("night")).toBe(ist("2026-12-10T20:00:00"));
  });
  it("reads 'in an hour' and keeps every call inside the calling hours and days", () => {
    expect(at("in one hour")).toBe(ist("2026-12-10T18:30:00"));
    expect(at("after 30 minutes")).toBe(ist("2026-12-10T18:00:00"));
    expect(at("10 pm")).toBe(ist("2026-12-11T09:00:00"));
    expect(at("tomorrow", new Date("2026-12-12T15:00:00Z"))).toBe(ist("2026-12-14T09:00:00")); // Saturday night -> Monday
  });
  it("gives up when no time is said, so the team decides", () => {
    expect(at("call me later")).toBeNull();
    expect(at("")).toBeNull();
    expect(at(null as never)).toBeNull();
  });
});

describe("call-backs from real calls (11 Dec)", () => {
  const noon = new Date("2026-12-11T06:41:00Z"); // 12:11 pm IST
  it("reads '7 to 8' and '7 o'clock' as the evening", () => {
    expect(at("7 to 8", noon)).toBe(ist("2026-12-11T19:00:00"));
    expect(at("7 o’clock", noon)).toBe(ist("2026-12-11T19:00:00"));
  });
  it("'in 3 hours' (no time given) stays inside calling hours", () => {
    expect(at("in 3 hours", noon)).toBe(ist("2026-12-11T15:11:00"));
    expect(at("in 3 hours", new Date("2026-12-11T14:00:00Z"))).toBe(ist("2026-12-12T09:00:00")); // 7:30 pm + 3 h is past 9 pm
  });
});
