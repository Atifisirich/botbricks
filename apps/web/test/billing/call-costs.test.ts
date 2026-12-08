import { describe, expect, it, vi } from "vitest";
import { afterAll } from "vitest";
import { mkCall, mkTenant, pool } from "../campaigns/helpers";

vi.mock("../../src/lib/db", () => ({ pool }));
const { callLog, callLogCsv, costSummary, parseCostParams, perCall, perMinute } = await import("../../src/lib/billing/call-costs");

afterAll(async () => { await pool.end(); });

describe("what calls cost the owner", () => {
  it("adds up each call, splits Sarvam and Plivo where known, and filters by business", async () => {
    const s = await mkTenant();
    const parts = { stt: 10, sarvamVoice: 40, plivoVoice: 0, ai: 5, phone: 60, voices: "sarvam" };
    for (const [cost, split] of [[115, parts], [85, null]] as const) {
      const id = await mkCall(s, {});
      await pool.query(`insert into usage_records(tenant_id,product_id,conversation_id,unit,raw_seconds,billed_units,amount_paise,provider_cost_paise,cost_parts)
        values ($1,$2,$3,'minute',60,1,700,$4,$5)`, [s.t, s.productId, id, cost, split && JSON.stringify(split)]);
    }
    const range = parseCostParams({ tenant: s.t });
    const sum = await costSummary(range);
    expect(sum.all).toMatchObject({ calls: 2, seconds: 120, costPaise: 200, chargedPaise: 1400, splitCalls: 1, splitSeconds: 60, sarvamPaise: 55, plivoPaise: 60 });
    expect(sum.businesses).toHaveLength(1);
    expect(perCall(sum.all)).toBe(100);
    expect(perMinute(sum.all.costPaise, sum.all.seconds)).toBe(100);
    const log = await callLog(range, 10);
    expect(log.map(c => c.costPaise).sort((a, b) => a - b)).toEqual([85, 115]);
    expect(log.find(c => c.costPaise === 85)!.sarvamPaise).toBeNull();
    expect(callLogCsv(log).split("\n")[0]).toContain("your_cost_inr");
    expect((await costSummary(parseCostParams({ tenant: s.t, from: "2020-01-01", to: "2020-01-02" }))).all.calls).toBe(0);
  });
});
