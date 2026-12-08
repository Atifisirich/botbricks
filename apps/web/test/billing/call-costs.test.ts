import { describe, expect, it, vi } from "vitest";
import { afterAll } from "vitest";
import { mkCall, mkTenant, pool } from "../campaigns/helpers";

vi.mock("../../src/lib/db", () => ({ pool }));
const { callLog, callLogCsv, costSummary, parseCostParams, perCall, perMinute, voiceRates } = await import("../../src/lib/billing/call-costs");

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

  it("gives one cost a minute for each voice engine, from calls of a minute or more", async () => {
    await pool.query("delete from usage_records where cost_parts is not null");
    const s = await mkTenant();
    const add = async (seconds: number, parts: object) => {
      const id = await mkCall(s, {});
      await pool.query(`insert into usage_records(tenant_id,product_id,conversation_id,unit,raw_seconds,billed_units,amount_paise,provider_cost_paise,cost_parts)
        values ($1,$2,$3,'minute',$4,1,700,200,$5)`, [s.t, s.productId, id, seconds, JSON.stringify(parts)]);
    };
    for (let i = 0; i < 5; i++) await add(120, { stt: 16, sarvamVoice: 200, plivoVoice: 0, ai: 4, phone: 160, voices: "sarvam" });
    await add(5, { stt: 1, sarvamVoice: 5, plivoVoice: 0, ai: 1, phone: 70, voices: "sarvam" });   // too short to count
    const [plivo, sarvam] = await voiceRates();
    expect(sarvam).toMatchObject({ engine: "sarvam", measured: true, calls: 5, perMinute: 190, phone: 80, voice: 100, brain: 10, toPlivo: 80, toSarvam: 110 });
    // No Plivo-voice calls yet: the same call at Plivo's voice price.
    expect(plivo).toMatchObject({ engine: "plivo", measured: false, phone: 80, voice: 32.5, brain: 10, toPlivo: 112.5, toSarvam: 10 });
  });
});
