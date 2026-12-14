import { afterAll, describe, expect, it, vi } from "vitest";
import { mkCall, mkTenant, pool } from "../campaigns/helpers";

vi.mock("../../src/lib/db", () => ({ pool }));
const { spendBreakdown, talkTime } = await import("../../src/lib/billing/spend");

afterAll(async () => { await pool.end(); });

describe("what a business was charged", () => {
  it("splits short calls, longer calls by minutes billed, and free ones", async () => {
    const s = await mkTenant();
    // [talk seconds, minutes billed, paise charged]
    for (const [sec, min, paise] of [[12, 1, 500], [29, 1, 500], [30, 1, 500], [75, 2, 1000], [100, 2, 1000], [0, 0, 0]]) {
      const id = await mkCall(s, {});
      await pool.query(`insert into usage_records(tenant_id,product_id,conversation_id,unit,raw_seconds,billed_units,amount_paise,provider_cost_paise)
        values ($1,$2,$3,'minute',$4,$5,$6,0)`, [s.t, s.productId, id, sec, min, paise]);
    }
    const r = await spendBreakdown(pool, s.t);
    expect(r.shortSeconds).toBe(30);
    expect(r.short).toMatchObject({ calls: 2, seconds: 41, minutes: 2, paise: 1000 });
    expect(r.long.map(l => [l.each, l.calls, l.paise])).toEqual([[1, 1, 500], [2, 2, 2000]]);
    expect(r.longTotal).toMatchObject({ calls: 3, paise: 2500 });
    expect(r.free).toMatchObject({ calls: 1, paise: 0 });
    expect(r.total).toMatchObject({ calls: 6, minutes: 8, paise: 3500 });
    expect((await spendBreakdown(pool, (await mkTenant()).t)).total.calls).toBe(0);
    expect((await spendBreakdown(pool, s.t, { campaignId: "00000000-0000-0000-0000-000000000000" })).total.calls).toBe(0);
  });
  it("says talk time in words", () => {
    expect([talkTime(45), talkTime(250), talkTime(3900)]).toEqual(["45 s", "4 min 10 s", "1 h 5 min"]);
  });
});
