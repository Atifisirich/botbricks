import { describe, it, expect } from "vitest";
import * as C from "../src";

describe("phone", () => {
  it("normalizes", () => {
    expect(C.toE164IN("98765 43210")).toBe("+919876543210");
    expect(C.toE164IN("+91-9876543210")).toBe("+919876543210");
    expect(C.toE164IN("09876543210")).toBe("+919876543210");
    expect(C.toE164IN("12345")).toBeNull();
    expect(C.toE164IN("+14155550123")).toBeNull();
  });
  it("import dedupes and flags invalid", () => {
    const r = C.normalizeImport([
      { name: "A", phone: "9876543210" }, { name: "B", phone: "+919876543210" },
      { name: "C", phone: "123" }, { name: "", phone: "9123456789" }]);
    expect(r.valid).toHaveLength(1); expect(r.duplicates).toHaveLength(1); expect(r.invalid).toHaveLength(2);
  });
});
describe("billing", () => {
  it("pulse rounding up", () => {
    expect(C.billedMinutes(1, true)).toBe(1);
    expect(C.billedMinutes(60, true)).toBe(1);
    expect(C.billedMinutes(61, true)).toBe(2);
    expect(C.billedMinutes(90, true, { pulseSeconds: 30 })).toBe(1.5);
  });
  it("unanswered not charged by default", () => {
    expect(C.billedMinutes(30, false)).toBe(0);
    expect(C.billedMinutes(30, false, { chargeUnanswered: true })).toBe(1);
  });
  it("bundled minutes first", () => {
    expect(C.chargeUsage(5, 3, 700)).toEqual({ billedMinutes: 5, bundledUsed: 3, chargedMinutes: 2, amountPaise: 1400 });
    expect(C.chargeUsage(2, 10, 700).amountPaise).toBe(0);
  });
  it("floor warning", () => {
    expect(C.effectiveRate({ ratePaise: 400, floorPaise: 500 }).belowFloor).toBe(true);
  });
  it("wallet", () => {
    expect(C.canPlaceCall({ balancePaise: 0, creditLimitPaise: 0 })).toBe(false);
    expect(C.canPlaceCall({ balancePaise: 0, creditLimitPaise: 100 })).toBe(false); // below the Rs 5 floor
    expect(C.canPlaceCall({ balancePaise: 0, creditLimitPaise: 100 }, 0)).toBe(true);
    expect(C.canPlaceCall({ balancePaise: 499, creditLimitPaise: 0 })).toBe(false);
    expect(C.canPlaceCall({ balancePaise: 500, creditLimitPaise: 0 })).toBe(true);
    expect(C.deductWallet({ balancePaise: 500, creditLimitPaise: 0 }, 700).balancePaise).toBe(-200);
  });
  it("pro-rates upgrade", () => {
    const s = new Date("2026-01-01"), e = new Date("2027-01-01");
    expect(C.prorateUpgrade(3000000, 5500000, new Date("2026-07-02T12:00:00Z"), s, e)).toBeGreaterThan(1200000);
    expect(C.prorateUpgrade(3000000, 5500000, s, s, e)).toBe(2500000);
    expect(C.prorateUpgrade(5500000, 3000000, s, s, e)).toBe(0);
  });
  it("GST split", () => {
    expect(C.computeGst(3000000, "36", "36")).toMatchObject({ cgstPaise: 270000, sgstPaise: 270000, igstPaise: 0, totalPaise: 3540000 });
    expect(C.computeGst(3000000, "36", "29")).toMatchObject({ cgstPaise: 0, igstPaise: 540000, totalPaise: 3540000 });
    const odd = C.computeGst(101, "36", "36"); expect(odd.cgstPaise + odd.sgstPaise).toBe(Math.round(101 * 0.18));
  });
  it("financial year / invoice no", () => {
    expect(C.financialYear(new Date("2026-03-31"))).toBe("2025-26");
    expect(C.financialYear(new Date("2026-04-01"))).toBe("2026-27");
    expect(C.invoiceNumber("2026-27", 7)).toBe("BB/2026-27/00007");
  });
});
describe("entitlements", () => {
  const e = { maxActiveAgents: 3, maxUsers: 10, maxConcurrentCalls: 5, expiresAt: null };
  it("limits active agents", () => {
    expect(C.canActivateAgent(e, 2).ok).toBe(true);
    expect(C.canActivateAgent(e, 3).ok).toBe(false);
    expect(C.canActivateAgent({ ...e, expiresAt: new Date(0) }, 0).ok).toBe(false);
  });
  it("concurrency capped by global", () => { expect(C.campaignConcurrencyCap(e, 3)).toBe(3); });
});
describe("calling window", () => {
  const w = { startHour: 8, endHour: 22, days: [1, 2, 3, 4, 5, 6] };
  it("clamps to 9-21 IST", () => {
    expect(C.clampWindow(w)).toMatchObject({ startHour: 9, endHour: 21 });
    // 03:29 UTC = 08:59 IST (blocked); 03:30 UTC = 09:00 IST Mon (allowed)
    expect(C.isWithinWindow(new Date("2026-12-07T03:29:00Z"), w)).toBe(false);
    expect(C.isWithinWindow(new Date("2026-12-07T03:30:00Z"), w)).toBe(true);
    expect(C.isWithinWindow(new Date("2026-12-07T15:30:00Z"), w)).toBe(false); // 21:00 IST
    expect(C.isWithinWindow(new Date("2026-12-06T06:00:00Z"), w)).toBe(false); // Sunday
  });
});
describe("dnc", () => {
  it("filters tenant+global", () => {
    const r = C.filterDnc([{ phone: "+911" }, { phone: "+912" }, { phone: "+913" }], new Set(["+911"]), new Set(["+912"]));
    expect(r.allowed.map(x => x.phone)).toEqual(["+913"]); expect(r.blocked).toHaveLength(2);
  });
});
describe("scheduler", () => {
  it("respects tenant caps + global limit, fair across tenants", () => {
    const r = C.allocateSlots([
      { campaignId: "a1", tenantId: "A", pending: 100, tenantCap: 5 },
      { campaignId: "b1", tenantId: "B", pending: 100, tenantCap: 5 }], { activeByTenant: {}, activeTotal: 0 }, 6);
    expect(r.a1 + r.b1).toBe(6); expect(r.a1).toBe(3); expect(r.b1).toBe(3);
  });
  it("tenant cap honoured, round robin across campaigns", () => {
    const r = C.allocateSlots([
      { campaignId: "a1", tenantId: "A", pending: 10, tenantCap: 4 },
      { campaignId: "a2", tenantId: "A", pending: 10, tenantCap: 4 }], { activeByTenant: { A: 2 }, activeTotal: 2 }, 50);
    expect(r.a1 + r.a2).toBe(2); expect(r.a1).toBe(1);
  });
  it("retry rules", () => {
    const rule = { maxAttempts: 3, gapMinutes: 60, retryOutcomes: ["no_answer"] };
    const now = new Date("2026-01-01T00:00:00Z");
    expect(C.nextRetryAt(1, "no_answer", rule, now)?.toISOString()).toBe("2026-01-01T01:00:00.000Z");
    expect(C.nextRetryAt(3, "no_answer", rule, now)).toBeNull();
    expect(C.nextRetryAt(1, "interested", rule, now)).toBeNull();
  });
});
describe("widget config", () => {
  const base = { type: "bar", title: "t", source: { kind: "agent" } };
  it("accepts valid", () => { expect(C.parseWidgetConfig(base).success).toBe(true); });
  it("rejects raw SQL / unknown keys", () => {
    expect(C.parseWidgetConfig({ ...base, sql: "select * from tenants" }).success).toBe(false);
    expect(C.parseWidgetConfig({ ...base, filters: [{ field: "a; drop table x", op: "eq", value: 1 }] }).success).toBe(false);
  });
  it("needs fieldKey for field metrics", () => {
    expect(C.parseWidgetConfig({ ...base, metric: "sum_field" }).success).toBe(false);
    expect(C.parseWidgetConfig({ ...base, metric: "sum_field", fieldKey: "fee_due" }).success).toBe(true);
  });
});
