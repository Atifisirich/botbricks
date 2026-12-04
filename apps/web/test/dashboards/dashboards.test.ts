import { describe, it, expect, beforeAll, afterAll, afterEach, inject, vi } from "vitest";
import pg from "pg";
import { randomUUID as uuid } from "node:crypto";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); }, notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("@/lib/db", async () => {
  const { default: pgm } = await import("pg");
  return { pool: new pgm.Pool({ host: "localhost", user: "postgres", password: process.env.PGPASSWORD ?? "postgres", database: "botbricks_dash_test" }) };
});

import { pool } from "@/lib/db";
import * as store from "@/lib/dashboards/store";
import * as actions from "@/app/dashboards/actions";

const fx = inject("fixtures");
const asUser = (tenantId: string, role: "tenant_admin" | "agent_manager" | "viewer") => {
  process.env.DEMO_TENANT_ID = tenantId; process.env.DEMO_ROLE = role; process.env.DEMO_USER_ID = "00000000-0000-0000-0000-0000000000aa";
};
const kpi = { type: "kpi", title: "Calls", source: { kind: "tenant" }, metric: "count_calls" };
const count = async (sql: string, p: unknown[]) => Number((await pool.query(sql, p)).rows[0].count);

afterAll(async () => { await (pool as pg.Pool).end(); });
afterEach(() => { vi.unstubAllGlobals(); delete process.env.LLM_BASE_URL; delete process.env.LLM_API_KEY; delete process.env.LLM_MODEL; });

describe("store is tenant-scoped", () => {
  let dashA: string;
  beforeAll(async () => {
    dashA = await store.createDashboard(pool, fx.A.id, uuid(), { name: "A board" });
    await store.addWidget(pool, fx.A.id, dashA, kpi);
  });
  it("tenant B cannot read, change, share, duplicate or delete tenant A's dashboard", async () => {
    expect(await store.getDashboard(pool, fx.B.id, dashA)).toBeNull();
    expect((await store.listDashboards(pool, fx.B.id)).some(d => d.id === dashA)).toBe(false);
    await expect(store.renameDashboard(pool, fx.B.id, dashA, "pwned")).rejects.toThrow(/not found/);
    await expect(store.setShared(pool, fx.B.id, dashA, true)).rejects.toThrow(/not found/);
    await expect(store.duplicateDashboard(pool, fx.B.id, uuid(), dashA)).rejects.toThrow(/not found/);
    await expect(store.addWidget(pool, fx.B.id, dashA, kpi)).rejects.toThrow(/not found/);
    await expect(store.setRoleDefault(pool, fx.B.id, dashA, "viewer")).rejects.toThrow(/not found/);
    await store.deleteDashboard(pool, fx.B.id, dashA);
    expect(await store.getDashboard(pool, fx.A.id, dashA)).not.toBeNull();
  });
  it("hostile widget configs are rejected on save", async () => {
    await expect(store.addWidget(pool, fx.A.id, dashA, { ...kpi, source: { kind: "agent", id: fx.B.agent } })).rejects.toThrow(/not found/);
    await expect(store.addWidget(pool, fx.A.id, dashA, { ...kpi, metric: "count_field_value", fieldKey: "b_only" })).rejects.toThrow(/Unknown field/);
    await expect(store.addWidget(pool, fx.A.id, dashA, { ...kpi, sql: "select 1" })).rejects.toThrow(/Invalid widget config/);
    await expect(store.createDashboard(pool, fx.A.id, uuid(), { name: "x", agentId: fx.B.agent })).rejects.toThrow(/not found/);
    await expect(store.createDashboard(pool, fx.A.id, uuid(), { name: "x", branchId: fx.B.b1 })).rejects.toThrow(/not found/);
    expect(await count("select count(*) from dashboard_widgets where dashboard_id = $1", [dashA])).toBe(1);
  });
  it("layout save only touches widgets of that tenant's dashboard", async () => {
    const w = (await store.getDashboard(pool, fx.A.id, dashA))!.widgets[0]!;
    await store.saveLayout(pool, fx.B.id, dashA, [{ i: w.id, x: 5, y: 5, w: 2, h: 2 }]);
    expect((await store.getDashboard(pool, fx.A.id, dashA))!.widgets[0]!.layout).toMatchObject({ x: 0 });
    await store.saveLayout(pool, fx.A.id, dashA, [{ i: w.id, x: 6, y: 1, w: 6, h: 4 }]);
    expect((await store.getDashboard(pool, fx.A.id, dashA))!.widgets[0]!.layout).toMatchObject({ x: 6, y: 1, w: 6, h: 4 });
    await expect(store.saveLayout(pool, fx.A.id, dashA, [{ i: w.id, x: 99, y: 0, w: 1, h: 1 }])).rejects.toThrow();
  });
  it("share link resolves only inside the owning tenant and stops when unshared", async () => {
    const token = (await store.setShared(pool, fx.A.id, dashA, true))!;
    expect((await store.getSharedDashboard(pool, fx.A.id, token))?.dashboard.id).toBe(dashA);
    expect(await store.getSharedDashboard(pool, fx.B.id, token)).toBeNull();
    expect(await store.getSharedDashboard(pool, fx.A.id, "short")).toBeNull();
    await store.setShared(pool, fx.A.id, dashA, false);
    expect(await store.getSharedDashboard(pool, fx.A.id, token)).toBeNull();
  });
  it("duplicate copies widgets with fresh ids and matching layout ids", async () => {
    const copy = await store.duplicateDashboard(pool, fx.A.id, uuid(), dashA);
    const c = (await store.getDashboard(pool, fx.A.id, copy))!;
    expect(c.dashboard.name).toBe("A board (copy)");
    expect(c.widgets).toHaveLength(1);
    expect(c.widgets[0]!.layout.i).toBe(c.widgets[0]!.id);
    expect(c.widgets[0]!.id).not.toBe((await store.getDashboard(pool, fx.A.id, dashA))!.widgets[0]!.id);
    expect(c.dashboard.is_home).toBe(false);
  });
  it("default dashboard per role beats the home flag; home is exclusive", async () => {
    const t = uuid(); await pool.query("insert into tenants (id, name) values ($1, 'home tenant')", [t]);
    const d1 = await store.createDashboard(pool, t, uuid(), { name: "one" }); const d2 = await store.createDashboard(pool, t, uuid(), { name: "two" });
    await store.setHome(pool, t, d1);
    expect(await store.resolveHomeDashboardId(pool, t, "viewer")).toBe(d1);
    await store.setRoleDefault(pool, t, d2, "viewer");
    expect(await store.resolveHomeDashboardId(pool, t, "viewer")).toBe(d2);
    expect(await store.resolveHomeDashboardId(pool, t, "tenant_admin")).toBe(d1);
    await store.setHome(pool, t, d2);
    expect((await store.listDashboards(pool, t)).filter(d => d.is_home).map(d => d.id)).toEqual([d2]);
    await expect(store.setHome(pool, t, await store.createDashboard(pool, fx.A.id, uuid(), { name: "x" }))).rejects.toThrow(/not found/);
  });
  it("saved views keep only a valid branch of the tenant", async () => {
    await store.saveView(pool, fx.A.id, dashA, "Manneguda", { branchId: fx.A.b1 });
    expect((await store.listSavedViews(pool, fx.A.id, dashA))[0]!.state).toEqual({ branchId: fx.A.b1 });
    await expect(store.saveView(pool, fx.A.id, dashA, "bad", { branchId: fx.B.b1 })).rejects.toThrow(/not found/);
    await expect(store.saveView(pool, fx.A.id, dashA, "bad", { branchId: fx.A.b1, extra: 1 })).rejects.toThrow();
    expect(await store.validBranch(pool, fx.A.id, fx.B.b1)).toBeUndefined();
    expect(await store.validBranch(pool, fx.A.id, "1 or 1=1")).toBeUndefined();
    expect(await store.validBranch(pool, fx.A.id, fx.A.b1)).toBe(fx.A.b1);
  });
});

describe("server actions: roles", () => {
  let dash: string;
  beforeAll(async () => { dash = await store.createDashboard(pool, fx.A.id, uuid(), { name: "role board" }); });
  it("viewers are read-only on every mutating action", async () => {
    asUser(fx.A.id, "viewer");
    for (const r of [await actions.addWidgetAction(dash, kpi), await actions.setSharedAction(dash, true), await actions.saveLayoutAction(dash, []),
      await actions.renameDashboardAction(dash, "x"), await actions.setHomeAction(dash), await actions.setRoleDefaultAction(dash, "viewer"),
      await actions.previewWidgetAction(kpi, {}), await actions.aiWidgetAction("anything"), await actions.removeWidgetAction(dash, uuid())])
      expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/read-only/i) });
    const fd = new FormData(); fd.set("name", "nope");
    await expect(actions.createDashboardAction(fd)).rejects.toThrow(/Read-only/);
    const fd2 = new FormData(); fd2.set("id", dash);
    await expect(actions.deleteDashboardAction(fd2)).rejects.toThrow(/Read-only/);
    await expect(actions.duplicateDashboardAction(fd2)).rejects.toThrow(/Read-only/);
    expect(await count("select count(*) from dashboard_widgets where dashboard_id = $1", [dash])).toBe(0);
    expect((await store.getDashboard(pool, fx.A.id, dash))!.dashboard.shared).toBe(false);
  });
  it("viewers can use insights", async () => {
    asUser(fx.A.id, "viewer");
    const r = await actions.insightsAction();
    expect(r.ok && r.insights.facts.walletBalanceRupees).toBe(5000);
  });
  it("managers can edit; session tenant is the only scope (B's dashboard is untouchable)", async () => {
    asUser(fx.A.id, "agent_manager");
    expect(await actions.addWidgetAction(dash, kpi)).toMatchObject({ ok: true });
    const other = await store.createDashboard(pool, fx.B.id, uuid(), { name: "B board" });
    expect(await actions.addWidgetAction(other, kpi)).toMatchObject({ ok: false });
    expect(await actions.renameDashboardAction(other, "pwned")).toMatchObject({ ok: false });
    expect((await store.getDashboard(pool, fx.B.id, other))!.dashboard.name).toBe("B board");
    expect(await actions.addWidgetAction(dash, { ...kpi, source: { kind: "agent", id: fx.B.agent } })).toMatchObject({ ok: false });
    const p = await actions.previewWidgetAction({ ...kpi, metric: "count_calls", dateRange: { preset: "30d" } }, { branchId: fx.B.b1 });
    expect(p.ok && p.result.value).toBe(fx.A.convs.length); // a foreign branch id is ignored; B's rows never appear
  });
});

describe("server actions: AI with a mocked endpoint", () => {
  const useLlm = (out: unknown) => {
    process.env.LLM_BASE_URL = "https://llm.test/v1"; process.env.LLM_API_KEY = "k"; process.env.LLM_MODEL = "m";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }), { status: 200 })));
  };
  it("not configured -> friendly error, nothing breaks", async () => {
    asUser(fx.A.id, "tenant_admin");
    expect(await actions.aiWidgetAction("calls")).toMatchObject({ ok: false, error: expect.stringMatching(/not configured/) });
    expect(await actions.askAction("how many calls?")).toMatchObject({ ok: false });
    expect(await actions.insightsAction()).toMatchObject({ ok: true });
  });
  it("preview returns a validated config + data; nothing is saved until Add", async () => {
    asUser(fx.A.id, "tenant_admin");
    useLlm({ type: "bar", title: "Calls by grade", source: { kind: "tenant" }, metric: "count_calls", groupBy: "field", fieldKey: "child_grade", dateRange: { preset: "30d" } });
    const before = await count("select count(*) from dashboard_widgets where tenant_id = $1", [fx.A.id]);
    const r = await actions.aiWidgetAction("calls by grade");
    expect(r.ok && r.config.groupBy).toBe("field");
    expect(r.ok && r.result.rows.length).toBeGreaterThan(0);
    expect(await count("select count(*) from dashboard_widgets where tenant_id = $1", [fx.A.id])).toBe(before);
  });
  it("hostile model output is rejected end to end", async () => {
    asUser(fx.A.id, "tenant_admin");
    useLlm({ type: "kpi", title: "x", source: { kind: "agent", id: fx.B.agent } });
    expect(await actions.aiWidgetAction("show b")).toMatchObject({ ok: false, error: expect.stringMatching(/not in this tenant/) });
    useLlm({ type: "kpi", title: "x", source: { kind: "tenant" }, sql: "drop table agents" });
    expect(await actions.aiWidgetAction("sql")).toMatchObject({ ok: false });
    useLlm({ type: "kpi", title: "x", source: { kind: "agent", id: fx.B.agent } });
    expect(await actions.askAction("b?")).toMatchObject({ ok: false });
  });
  it("ask your data returns answer, chart and a link", async () => {
    asUser(fx.A.id, "viewer");
    useLlm({ type: "kpi", title: "Calls", source: { kind: "tenant" }, metric: "count_calls", dateRange: { preset: "30d" } });
    const r = await actions.askAction("how many calls?");
    expect(r.ok && r.answer.link).toMatch(/^\/dashboards\/explore\?c=/);
    expect(r.ok && r.answer.chart.result.rows.length).toBeGreaterThan(0);
  });
});
