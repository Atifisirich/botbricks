import { describe, it, expect, beforeAll, afterAll, inject } from "vitest";
import pg from "pg";
import { randomUUID as uuid } from "node:crypto";
import { LayoutItem, parseWidgetConfig } from "@botbricks/core";
import {
  createDefaultDashboard, isReportDue, parseStoredDefault, renderDashboardSnapshotPdf, requiredFieldKeys, runDueReports, runWidgetQuery,
  selectDueReports, CATEGORY_DEFAULTS, type ReportEmail, type ReportSender,
} from "../src";
import { DB, NOW } from "./seed";

const fx = inject("fixtures");
const now = new Date(NOW);
let pool: pg.Pool;
beforeAll(() => { pool = new pg.Pool({ host: "localhost", user: "postgres", password: process.env.PGPASSWORD ?? "postgres", database: DB }); });
afterAll(async () => { await pool.end(); });

async function widgetsOf(dashboardId: string) {
  return (await pool.query("select id, config, layout from dashboard_widgets where dashboard_id = $1", [dashboardId])).rows;
}

describe("category default dashboards", () => {
  it("code defaults are valid configs and cover the Education–School brief", () => {
    const titles = CATEGORY_DEFAULTS.edu_school!.map(c => c.title.toLowerCase()).join("|");
    for (const k of ["fees promised by grade", "fees collected", "admission interest per branch", "attendance", "recent calls", "wallet"]) expect(titles).toContain(k);
    for (const c of CATEGORY_DEFAULTS.edu_school!) expect(parseWidgetConfig(c).success).toBe(true);
  });
  it("tenant A (school) gets a home dashboard; every widget runs; layout items are valid", async () => {
    const { dashboardId, widgetCount } = await createDefaultDashboard(pool, fx.A.id, { ownerId: uuid() });
    const ws = await widgetsOf(dashboardId);
    expect(ws.length).toBe(widgetCount);
    expect(ws.map(w => w.config.title)).toEqual(expect.arrayContaining(["Fees promised by grade", "Recent calls", "Wallet and minutes", "Calls this week"]));
    // A has no already_paid/absence_reason/interested_in_admission fields: those widgets are skipped, not broken
    expect(ws.map(w => w.config.title)).not.toContain("Admission interest per branch");
    for (const w of ws) {
      expect(LayoutItem.safeParse(w.layout).success).toBe(true);
      expect(w.layout.i).toBe(w.id);
      await runWidgetQuery(pool, fx.A.id, w.config, { now });
    }
    const d = (await pool.query("select is_home, tenant_id from dashboards where id = $1", [dashboardId])).rows[0];
    expect(d).toMatchObject({ is_home: true, tenant_id: fx.A.id });
  });
  it("a tenant with no category gets the generic default", async () => {
    const { dashboardId } = await createDefaultDashboard(pool, fx.B.id);
    const titles = (await widgetsOf(dashboardId)).map(w => w.config.title);
    expect(titles).toContain("Recent calls");
    expect(titles).not.toContain("Fees promised by grade");
  });
  it("business_categories.default_dashboard overrides the code default, invalid entries dropped", async () => {
    const slug = "cat_" + uuid().slice(0, 8);
    const cat = (await pool.query("insert into business_categories (slug, name, default_dashboard) values ($1, 'x', $2::jsonb) returning id", [slug,
      JSON.stringify([{ type: "kpi", title: "Custom KPI", source: { kind: "tenant" } }, { type: "kpi", title: "bad", source: { kind: "tenant" }, sql: "x" }, { config: { type: "note", title: "N", source: { kind: "tenant" }, text: "hi" }, layout: { x: 0, y: 0, w: 12, h: 2 } }])])).rows[0].id;
    const t = uuid(); await pool.query("insert into tenants (id, name, category_id) values ($1, 'cat tenant', $2)", [t, cat]);
    const { dashboardId } = await createDefaultDashboard(pool, t);
    expect((await widgetsOf(dashboardId)).map(w => w.config.title).sort()).toEqual(["Custom KPI", "N"]);
    expect(parseStoredDefault("nope")).toEqual([]);
  });
  it("per-agent starter dashboard is built from the agent's fields and pinned to it", async () => {
    const { dashboardId } = await createDefaultDashboard(pool, fx.A.id, { agentId: fx.A.agent });
    const ws = await widgetsOf(dashboardId);
    expect(ws.length).toBeGreaterThan(4);
    for (const w of ws) { expect(w.config.source).toEqual({ kind: "agent", id: fx.A.agent }); await runWidgetQuery(pool, fx.A.id, w.config, { now }); }
    expect((await pool.query("select agent_id from dashboards where id = $1", [dashboardId])).rows[0].agent_id).toBe(fx.A.agent);
    await expect(createDefaultDashboard(pool, fx.A.id, { agentId: fx.B.agent })).rejects.toThrow(/Agent not found/);
  });
  it("requiredFieldKeys ignores plain columns", () => {
    const c = parseWidgetConfig({ type: "bar", title: "t", source: { kind: "tenant" }, groupBy: "field", fieldKey: "g", filters: [{ field: "outcome", op: "eq", value: "x" }, { field: "z", op: "eq", value: "1" }] });
    expect(requiredFieldKeys(c.success ? c.data : (null as never)).sort()).toEqual(["g", "z"]);
  });
});

describe("scheduled report due logic", () => {
  const at = (s: string) => new Date(s);
  it("daily: once per IST day, not before 08:00 IST", () => {
    expect(isReportDue("daily", null, at("2026-12-04T03:00:00Z"))).toBe(true);           // 08:30 IST
    expect(isReportDue("daily", null, at("2026-12-04T02:00:00Z"))).toBe(false);          // 07:30 IST
    expect(isReportDue("daily", at("2026-12-04T03:00:00Z"), at("2026-12-04T10:00:00Z"))).toBe(false);
    expect(isReportDue("daily", at("2026-12-03T03:00:00Z"), at("2026-12-04T03:00:00Z"))).toBe(true);
  });
  it("weekly: roughly every 7 days", () => {
    expect(isReportDue("weekly", at("2026-11-27T03:00:00Z"), at("2026-12-04T03:00:00Z"))).toBe(true);
    expect(isReportDue("weekly", at("2026-12-01T03:00:00Z"), at("2026-12-04T03:00:00Z"))).toBe(false);
    expect(isReportDue("monthly", null, at("2026-12-04T03:00:00Z"))).toBe(false);
  });
});

describe("snapshot PDF + report runner", () => {
  let dash: string; let alice: string; let outsider: string; let r1: string; let r2: string;
  beforeAll(async () => {
    dash = (await createDefaultDashboard(pool, fx.A.id, { name: "Report dash " + uuid().slice(0, 4) })).dashboardId;
    alice = uuid(); outsider = uuid();
    await pool.query("insert into profiles (user_id, email) values ($1, 'alice@a.test'), ($2, 'mallory@b.test')", [alice, outsider]);
    await pool.query("insert into memberships (tenant_id, user_id, role) values ($1, $2, 'viewer'), ($3, $4, 'tenant_admin')", [fx.A.id, alice, fx.B.id, outsider]);
    r1 = (await pool.query("insert into scheduled_reports (tenant_id, dashboard_id, cadence, recipients) values ($1, $2, 'daily', $3) returning id", [fx.A.id, dash, [alice, outsider]])).rows[0].id;
    r2 = (await pool.query("insert into scheduled_reports (tenant_id, dashboard_id, cadence, recipients, last_sent_at) values ($1, $2, 'weekly', $3, $4) returning id", [fx.A.id, dash, [alice], "2026-12-03T05:00:00Z"])).rows[0].id;
  });
  it("renders a PDF for the tenant's own dashboard only", async () => {
    const { pdf, filename } = await renderDashboardSnapshotPdf(pool, fx.A.id, dash, { now });
    expect(Buffer.from(pdf.slice(0, 5)).toString()).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(1500);
    expect(filename).toMatch(/\.pdf$/);
    await expect(renderDashboardSnapshotPdf(pool, fx.B.id, dash, { now })).rejects.toThrow(/not found/);
  });
  it("selects due reports and only current members of the report's tenant as recipients", async () => {
    const due = await selectDueReports(pool, now);
    const mine = due.filter(d => d.tenantId === fx.A.id);
    expect(mine.map(d => d.reportId)).toContain(r1);
    expect(mine.map(d => d.reportId)).not.toContain(r2); // weekly, sent yesterday
    expect(mine.find(d => d.reportId === r1)!.recipients.map(r => r.email)).toEqual(["alice@a.test"]); // mallory belongs to tenant B
  });
  it("sends through the injected sender and marks last_sent_at only on success", async () => {
    const sent: ReportEmail[] = [];
    const failing: ReportSender = { send: async () => { throw new Error("smtp down"); } };
    const s1 = await runDueReports(pool, failing, now);
    expect(s1.failed.some(f => f.reportId === r1 && /smtp down/.test(f.error))).toBe(true);
    expect((await pool.query("select last_sent_at from scheduled_reports where id = $1", [r1])).rows[0].last_sent_at).toBeNull();
    const s2 = await runDueReports(pool, { send: async m => { sent.push(m); } }, now);
    expect(s2.sent).toContain(r1);
    const mail = sent.find(m => m.to.includes("alice@a.test"))!;
    expect(mail.to).toEqual(["alice@a.test"]);
    expect(mail.attachment.contentType).toBe("application/pdf");
    expect(Buffer.from(mail.attachment.content.slice(0, 4)).toString()).toBe("%PDF");
    expect((await runDueReports(pool, { send: async () => {} }, now)).sent).not.toContain(r1); // already sent today
  });
});
