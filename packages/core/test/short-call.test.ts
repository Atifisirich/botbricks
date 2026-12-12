import { describe, expect, it } from "vitest";
import { applyShortCall } from "../src";

describe("short-call price", () => {
  const rule = { seconds: 30, paise: 300 };
  it("charges Rs 3 for an answered call under 30 seconds instead of Rs 5", () => {
    expect(applyShortCall(500, 5, true, rule)).toBe(300);
    expect(applyShortCall(500, 29, true, rule)).toBe(300);
  });
  it("leaves 30 seconds and longer at the normal charge", () => {
    expect(applyShortCall(500, 30, true, rule)).toBe(500);
    expect(applyShortCall(1000, 75, true, rule)).toBe(1000);
  });
  it("never charges more than normal, and free calls stay free", () => {
    expect(applyShortCall(0, 10, true, rule)).toBe(0);
    expect(applyShortCall(200, 10, true, rule)).toBe(200);
    expect(applyShortCall(500, 10, false, rule)).toBe(500);
    expect(applyShortCall(500, 10, true, null)).toBe(500);
  });
});
