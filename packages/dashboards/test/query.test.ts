import { describe, it, expect, beforeAll, afterAll, inject } from "vitest";
import pg from "pg";
import { randomUUID as uuid } from "node:crypto";
import { GROUP_BY, METRICS } from "@botbricks/core";
import { runWidgetQuery, WidgetQueryError, validateWidgetConfig } from "../src";
import { DB, NOW, type TenantSeed } from "./seed";

const fx = inject("fixtures");
const now = new Date(NOW);
let pool: pg.Pool;
beforeAll(() => { pool = new pg.Pool({ host: "localhost", user: "postgres", password: process.env.PGPASSWORD ?? "postgres", database: DB }); });
afterAll(async () => { await pool.end(); });

const base = { type: "kpi", title: "t", source: { kind: "tenant" } } as const;
const run = (tenant: TenantSeed, cfg: Record<string, unknown>, scope?: { agentId?: string; branchId?: string }) =>
  runWidgetQuery(pool, tenant.id, { ...base, ...cfg }, { now, scope });
const in30 = (t: TenantSeed) => t.convs; // every seeded conversation is within 30 days of NOW
const in7 = (t: TenantSeed) => t.convs.filter(c => c.key !== "c5");
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe("metrics return the caller's own numbers", () => {
  it("count_calls / count_connected / minutes / cost / sentiment for tenant A (7d)", async () => {
    const A = fx.A, rows = in7(A), done = rows.filter(c => c.status === "completed");
    expect((await run(A, { metric: "count_calls" })).value).toBe(rows.length);
    expect((await run(A, { metric: "count_connected" })).value).toBe(done.length);
    expect((await run(A, { metric: "sum_minutes" })).value).toBeCloseTo(sum(done.map(c => c.duration)) / 60, 2);
    expect((await run(A, { metric: "avg_duration" })).value).toBeCloseTo(sum(done.map(c => c.duration)) / done.length, 1);
    expect((await run(A, { metric: "sum_cost" })).value).toBeCloseTo(sum(rows.map(c => c.costPaise)) / 100, 2);
    const s = rows.filter(c => c.sentiment !== null).map(c => c.sentiment as number);
    expect((await run(A, { metric: "avg_sentiment" })).value).toBeCloseTo(sum(s) / s.length, 2);
  });
  it("field metrics", async () => {
    const A = fx.A, rows = in7(A);
    expect((await run(A, { metric: "sum_field", fieldKey: "score" })).value).toBe(sum(rows.map(c => Number(c.values?.score ?? 0))));
    expect((await run(A, { metric: "count_field_value", fieldKey: "fee_payment_promise_date" })).value).toBe(2);
    const scores = rows.filter(c => c.values?.score).map(c => Number(c.values?.score));
    expect((await run(A, { metric: "avg_field", fieldKey: "score" })).value).toBeCloseTo(sum(scores) / scores.length, 2);
    // yes/no conversion = yes answers / connected calls
    const done = rows.filter(c => c.status === "completed");
    expect((await run(A, { metric: "conversion_rate", fieldKey: "interested" })).value).toBeCloseTo((100 * rows.filter(c => c.values?.interested === "yes").length) / done.length, 1);
    // sum on a non-numeric field is refused
    await expect(run(A, { metric: "sum_field", fieldKey: "child_grade" })).rejects.toThrow(/not numeric/);
  });
  it("tenant B's numbers are its own", async () => {
    expect((await run(fx.B, { metric: "count_calls" })).value).toBe(4);
    expect((await run(fx.B, { metric: "sum_field", fieldKey: "score" })).value).toBe(400);
  });
});

describe("tenant isolation across every metric x groupBy", () => {
  const needsField = new Set(["count_field_value", "sum_field", "avg_field"]);
  for (const metric of METRICS) for (const groupBy of GROUP_BY) {
    it(`${metric} by ${groupBy}`, async () => {
      for (const [mine, other] of [[fx.A, fx.B], [fx.B, fx.A]] as const) {
        const cfg: Record<string, unknown> = { type: groupBy === "none" ? "kpi" : "bar", metric, groupBy, dateRange: { preset: "30d" } };
        if (needsField.has(metric) || groupBy === "field" || metric === "conversion_rate")
          cfg.fieldKey = metric === "sum_field" || metric === "avg_field" ? "score" : metric === "conversion_rate" ? "interested" : "child_grade";
        const res = await run(mine, cfg);
        const text = JSON.stringify(res.rows);
        // markers that exist only in the other tenant's data / names
        expect(text).not.toContain(other.id);
        expect(text).not.toContain("Tenant " + (other === fx.A ? "A" : "B"));
        expect(text).not.toContain("secret-b");
        if (metric === "count_calls" && groupBy !== "none") expect(sum(res.rows.map(r => r.value as number))).toBe(in30(mine).length);
        if (metric === "count_calls" && groupBy === "none") expect(res.value).toBe(in30(mine).length);
        if (metric === "sum_cost" && groupBy === "none") expect(res.value).toBeCloseTo(sum(in30(mine).map(c => c.costPaise)) / 100, 2);
      }
    });
  }
  it("same-named branches in two tenants are not merged", async () => {
    const r = await run(fx.A, { type: "bar", metric: "count_calls", groupBy: "branch", dateRange: { preset: "30d" } });
    expect(sum(r.rows.map(x => x.value as number))).toBe(fx.A.convs.length);
    const manneguda = r.rows.find(x => x.label === "Manneguda")!;
    expect(manneguda.value).toBe(fx.A.convs.filter(c => c.branch === "b1").length);
  });
  it("custom field filters / group by reading B-only keys is refused for A", async () => {
    await expect(run(fx.A, { metric: "count_field_value", fieldKey: "b_only" })).rejects.toThrow(/Unknown field/);
    await expect(run(fx.A, { filters: [{ field: "b_only", op: "eq", value: "secret-b" }] })).rejects.toThrow(/Unknown filter field/);
    expect((await run(fx.B, { metric: "count_field_value", fieldKey: "b_only" })).value).toBe(4);
  });
});

describe("hostile configs", () => {
  const sqlish = ["x') or 1=1 --", "score; drop table conversations", "score' or '1'='1", "a b", "SCORE", "1abc", 'x"y'];
  for (const bad of sqlish) {
    it(`fieldKey ${JSON.stringify(bad)} is rejected`, async () => {
      await expect(run(fx.A, { metric: "sum_field", fieldKey: bad })).rejects.toBeInstanceOf(WidgetQueryError);
    });
    it(`filter field ${JSON.stringify(bad)} is rejected`, async () => {
      await expect(run(fx.A, { filters: [{ field: bad, op: "eq", value: "1" }] })).rejects.toBeInstanceOf(WidgetQueryError);
    });
  }
  it("regex-valid but unknown names are rejected, never executed", async () => {
    await expect(run(fx.A, { filters: [{ field: "tenant_id", op: "eq", value: fx.B.id }] })).rejects.toThrow(/Unknown filter field/);
    await expect(run(fx.A, { filters: [{ field: "pg_sleep", op: "eq", value: "1" }] })).rejects.toThrow();
    await expect(run(fx.A, { metric: "sum_field", fieldKey: "pg_sleep" })).rejects.toThrow(/Unknown field/);
  });
  it("SQL in values stays data", async () => {
    const r = await run(fx.A, { filters: [{ field: "outcome", op: "eq", value: "x'; delete from conversations; --" }], metric: "count_calls" });
    expect(r.value).toBe(0);
    const f = await run(fx.A, { filters: [{ field: "child_grade", op: "eq", value: "5' or '1'='1" }], metric: "count_calls" });
    expect(f.value).toBe(0);
    expect(Number((await pool.query("select count(*) from conversations")).rows[0].count)).toBe(fx.A.convs.length + fx.B.convs.length);
  });
  it("other tenant's agent/campaign/branch ids are rejected", async () => {
    await expect(run(fx.A, { source: { kind: "agent", id: fx.B.agent } })).rejects.toThrow(/Agent not found/);
    await expect(run(fx.A, { source: { kind: "campaign", id: fx.B.campaign } })).rejects.toThrow(/Campaign not found/);
    await expect(run(fx.A, {}, { agentId: fx.B.agent })).rejects.toThrow(/Agent not found/);
    await expect(run(fx.A, {}, { branchId: fx.B.b1 })).rejects.toThrow(/Branch not found/);
    await expect(run(fx.A, { source: { kind: "channel", id: uuid() } })).rejects.toThrow(/Channel not found/);
  });
  it("filtering on another tenant's ids returns nothing", async () => {
    for (const field of ["agent_id", "campaign_id", "branch_id"]) {
      const id = field === "agent_id" ? fx.B.agent : field === "campaign_id" ? fx.B.campaign : fx.B.b1;
      expect((await run(fx.A, { filters: [{ field, op: "eq", value: id }] })).value).toBe(0);
      expect((await run(fx.A, { filters: [{ field, op: "in", value: [id] }] })).value).toBe(0);
    }
    await expect(run(fx.A, { filters: [{ field: "agent_id", op: "eq", value: "x' or 1=1" }] })).rejects.toThrow(/invalid id/);
  });
  it("rejects extra keys, raw SQL keys and bad tenant ids", async () => {
    await expect(runWidgetQuery(pool, fx.A.id, { ...base, sql: "select 1" })).rejects.toThrow(/Invalid widget config/);
    await expect(runWidgetQuery(pool, fx.A.id, { ...base, source: { kind: "tenant", tenantId: fx.B.id } })).rejects.toThrow(/Invalid widget config/);
    await expect(runWidgetQuery(pool, "1' or '1'='1", base)).rejects.toThrow(/Invalid tenant/);
    await expect(runWidgetQuery(pool, fx.A.id, { ...base, dateRange: { preset: "custom", from: "2026-01-01", to: "bogus" } })).rejects.toThrow();
    await expect(validateWidgetConfig(pool, fx.A.id, { ...base, fieldKey: "b_only", metric: "count_field_value" })).rejects.toThrow(/Unknown field/);
  });
  it("a nonexistent tenant sees nothing", async () => {
    expect((await runWidgetQuery(pool, uuid(), { ...base, metric: "count_calls" }, { now })).value).toBe(0);
  });
});

describe("filters, ranges, scopes", () => {
  it("operators", async () => {
    const A = fx.A;
    expect((await run(A, { filters: [{ field: "outcome", op: "eq", value: "Interested" }] })).value).toBe(in7(A).filter(c => c.outcome === "Interested").length);
    expect((await run(A, { filters: [{ field: "outcome", op: "in", value: ["Interested", "Not interested"] }] })).value).toBe(in7(A).filter(c => c.outcome).length);
    expect((await run(A, { filters: [{ field: "duration_sec", op: "gte", value: 90 }] })).value).toBe(in7(A).filter(c => c.duration >= 90).length);
    expect((await run(A, { filters: [{ field: "score", op: "gt", value: 5 }] })).value).toBe(in7(A).filter(c => Number(c.values?.score ?? 0) > 5).length);
    expect((await run(A, { filters: [{ field: "child_grade", op: "eq", value: "5" }] })).value).toBe(2);
    expect((await run(A, { filters: [{ field: "fee_payment_promise_date", op: "neq", value: "" }] })).value).toBe(2);
    await expect(run(A, { filters: [{ field: "outcome", op: "in", value: "Interested" }] })).rejects.toThrow(/needs a list/);
  });
  it("date ranges are calendar days in IST", async () => {
    const today = await run(fx.A, { metric: "count_calls", dateRange: { preset: "today" } });
    expect(today.value).toBe(2); // c1 (10:30 IST) and c6 (00:30 IST); c7 at 23:30 IST on 3 Dec is excluded
    expect(today.range.from).toBe("2026-12-03T18:30:00.000Z");
    const days = await run(fx.A, { type: "line", metric: "count_calls", groupBy: "day", dateRange: { preset: "7d" } });
    expect(days.rows.map(r => r.label)).toEqual(["2026-12-02", "2026-12-03", "2026-12-04"]);
    expect(days.rows.map(r => r.value)).toEqual([2, 2, 2]);
    const custom = await run(fx.A, { metric: "count_calls", dateRange: { preset: "custom", from: "2026-11-20", to: "2026-11-20" } });
    expect(custom.value).toBe(1);
    expect((await run(fx.A, { metric: "count_calls", dateRange: { preset: "this_month" } })).value).toBe(in7(fx.A).length);
  });
  it("agent and branch scope (per-agent dashboard / branch filter)", async () => {
    expect((await run(fx.A, { metric: "count_calls", dateRange: { preset: "30d" } }, { agentId: fx.A.agent })).value).toBe(7);
    expect((await run(fx.A, { metric: "count_calls", dateRange: { preset: "30d" } }, { branchId: fx.A.b2 })).value).toBe(fx.A.convs.filter(c => c.branch === "b2").length);
    expect((await run(fx.A, { source: { kind: "agent", id: fx.A.agent }, metric: "count_calls", dateRange: { preset: "30d" } })).value).toBe(7);
    expect((await run(fx.A, { source: { kind: "campaign", id: fx.A.campaign }, metric: "count_calls", dateRange: { preset: "30d" } })).value).toBe(2);
  });
});

describe("widget types", () => {
  it("recent calls, outcome breakdown, funnel, branch map, wallet", async () => {
    const recent = await run(fx.A, { type: "recent_calls" });
    expect(recent.rows.length).toBe(in7(fx.A).length);
    expect(JSON.stringify(recent.rows)).not.toContain(fx.B.id);
    const first = recent.rows[0] as { at: string }; const last = recent.rows[recent.rows.length - 1] as { at: string };
    expect(first.at >= last.at).toBe(true);
    const ob = await run(fx.A, { type: "outcome_breakdown" });
    expect(ob.rows.find(r => r.label === "Interested")?.value).toBe(in7(fx.A).filter(c => c.outcome === "Interested").length);
    const fu = await run(fx.A, { type: "funnel", dateRange: { preset: "30d" } });
    expect(fu.rows.map(r => r.value)).toEqual([7, 6, 3 + 0]); // calls, connected, converted (outcome=Interested x3)
    const map = await run(fx.A, { type: "branch_map", dateRange: { preset: "30d" } });
    expect(map.rows.find(r => r.label === "Manneguda")).toMatchObject({ lat: 17.4, lng: 78.5 });
    const w = await run(fx.A, { type: "wallet_meter" });
    expect(w.rows[0]).toMatchObject({ balance_paise: 500000, bundled_minutes_remaining: 100, low: false });
    expect((await run(fx.B, { type: "note", text: "hello" })).rows).toEqual([]);
  });
});
