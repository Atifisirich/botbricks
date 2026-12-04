import { LayoutItem, parseWidgetConfig, type WidgetConfig } from "@botbricks/core";
import type { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { FILTER_COLUMN_NAMES } from "./query";

export interface WidgetSpec { config: WidgetConfig; layout: { x: number; y: number; w: number; h: number } }
export interface AgentInfo { id: string; name: string; fields: { key: string; label: string; type: string; options?: string[] | null }[] }

const SIZES: Record<WidgetConfig["type"], { w: number; h: number }> = {
  kpi: { w: 3, h: 3 }, line: { w: 6, h: 6 }, bar: { w: 6, h: 6 }, pie: { w: 4, h: 6 }, donut: { w: 4, h: 6 }, funnel: { w: 4, h: 6 },
  table: { w: 12, h: 7 }, leaderboard: { w: 6, h: 6 }, recent_calls: { w: 12, h: 7 }, outcome_breakdown: { w: 6, h: 6 },
  branch_map: { w: 6, h: 7 }, wallet_meter: { w: 4, h: 4 }, note: { w: 6, h: 3 },
};
export const defaultSize = (t: WidgetConfig["type"]) => SIZES[t];

/** Flow-pack configs into the 12-column grid, left to right then wrapping. */
export function layoutWidgets(configs: WidgetConfig[], startY = 0): WidgetSpec[] {
  let x = 0, y = startY, rowH = 0;
  return configs.map(config => {
    const { w, h } = defaultSize(config.type);
    if (x + w > 12) { x = 0; y += rowH; rowH = 0; }
    const spec = { config, layout: { x, y, w, h } };
    x += w; rowH = Math.max(rowH, h);
    return spec;
  });
}

/** Field keys a config needs from collect_fields (field metric/group + filters that are not plain columns). */
export function requiredFieldKeys(c: WidgetConfig): string[] {
  const keys = new Set<string>();
  if (c.fieldKey) keys.add(c.fieldKey);
  for (const f of c.filters) if (!FILTER_COLUMN_NAMES.includes(f.field)) keys.add(f.field);
  return [...keys];
}

function mk(input: Record<string, unknown>): WidgetConfig {
  const r = parseWidgetConfig({ source: { kind: "tenant" }, ...input });
  if (!r.success) throw new Error(`Bad built-in widget "${String(input.title)}": ${r.error.message}`);
  return r.data;
}

const GENERIC: WidgetConfig[] = [
  mk({ type: "kpi", title: "Calls this week", metric: "count_calls", dateRange: { preset: "7d" } }),
  mk({ type: "kpi", title: "Connected calls", metric: "count_connected", dateRange: { preset: "7d" } }),
  mk({ type: "kpi", title: "Minutes used (30 days)", metric: "sum_minutes", dateRange: { preset: "30d" } }),
  mk({ type: "wallet_meter", title: "Wallet and minutes", dateRange: { preset: "30d" } }),
  mk({ type: "line", title: "Calls per day", metric: "count_calls", groupBy: "day", dateRange: { preset: "30d" } }),
  mk({ type: "outcome_breakdown", title: "Outcomes", metric: "count_calls", dateRange: { preset: "30d" } }),
  mk({ type: "recent_calls", title: "Recent calls", dateRange: { preset: "7d" } }),
];

/** Education – School. Field keys match the seeded school templates; widgets whose fields a tenant lacks are skipped. */
const EDU_SCHOOL: WidgetConfig[] = [
  mk({ type: "kpi", title: "Calls this week", metric: "count_calls", dateRange: { preset: "7d" } }),
  mk({ type: "kpi", title: "Connected calls", metric: "count_connected", dateRange: { preset: "7d" } }),
  mk({ type: "wallet_meter", title: "Wallet and minutes", dateRange: { preset: "30d" } }),
  mk({ type: "bar", title: "Fees promised by grade", metric: "count_calls", groupBy: "field", fieldKey: "child_grade", dateRange: { preset: "30d" },
    filters: [{ field: "fee_payment_promise_date", op: "neq", value: "" }] }),
  mk({ type: "bar", title: "Fees collected (already paid) by grade", metric: "count_calls", groupBy: "field", fieldKey: "child_grade", dateRange: { preset: "30d" },
    filters: [{ field: "already_paid", op: "eq", value: "yes" }] }),
  mk({ type: "bar", title: "Admission interest per branch", metric: "count_calls", groupBy: "branch", dateRange: { preset: "30d" },
    filters: [{ field: "interested_in_admission", op: "eq", value: "yes" }] }),
  mk({ type: "line", title: "Attendance calls per day", metric: "count_calls", groupBy: "day", dateRange: { preset: "30d" },
    filters: [{ field: "absence_reason", op: "neq", value: "" }] }),
  mk({ type: "outcome_breakdown", title: "Outcomes", metric: "count_calls", dateRange: { preset: "30d" } }),
  mk({ type: "recent_calls", title: "Recent calls", dateRange: { preset: "7d" } }),
];

/** Code defaults per business_categories.slug (used when the category row has no default_dashboard). */
export const CATEGORY_DEFAULTS: Record<string, WidgetConfig[]> = { edu_school: EDU_SCHOOL };

export function categoryDefaultWidgets(slug: string | null | undefined): WidgetConfig[] { return (slug && CATEGORY_DEFAULTS[slug]) || GENERIC; }

/** Parse business_categories.default_dashboard: array of widget configs or of { config, layout }. Invalid entries are dropped. */
export function parseStoredDefault(json: unknown): WidgetSpec[] {
  if (!Array.isArray(json)) return [];
  const loose: WidgetConfig[] = [];
  const specs: WidgetSpec[] = [];
  for (const item of json) {
    const hasLayout = typeof item === "object" && item !== null && "config" in item;
    const cfg = parseWidgetConfig(hasLayout ? (item as { config: unknown }).config : item);
    if (!cfg.success) continue;
    const lay = hasLayout ? LayoutItem.omit({ i: true }).safeParse((item as { layout?: unknown }).layout) : null;
    if (lay?.success) specs.push({ config: cfg.data, layout: lay.data }); else loose.push(cfg.data);
  }
  return [...specs, ...layoutWidgets(loose, specs.reduce((m, s) => Math.max(m, s.layout.y + s.layout.h), 0))];
}

/** Deterministic starter dashboard for one agent based on its collect_fields (also the fallback for the AI suggester). */
export function starterFromFields(agent: AgentInfo): WidgetSpec[] {
  const source = { kind: "agent" as const, id: agent.id };
  const lbl = (s: string) => s.slice(0, 80);
  const out: WidgetConfig[] = [
    mk({ type: "kpi", title: "Calls this week", source, metric: "count_calls", dateRange: { preset: "7d" } }),
    mk({ type: "kpi", title: "Connected calls", source, metric: "count_connected", dateRange: { preset: "7d" } }),
  ];
  const yesNo = agent.fields.filter(f => f.type === "yes_no").slice(0, 2);
  for (const f of yesNo) out.push(mk({ type: "kpi", title: lbl(`${f.label} (% of connected)`), source, metric: "conversion_rate", fieldKey: f.key, dateRange: { preset: "30d" } }));
  const numeric = agent.fields.find(f => f.type === "number" || f.type === "rating");
  if (numeric) out.push(mk({ type: "kpi", title: lbl(`Average ${numeric.label}`), source, metric: "avg_field", fieldKey: numeric.key, dateRange: { preset: "30d" } }));
  out.push(mk({ type: "line", title: "Calls per day", source, metric: "count_calls", groupBy: "day", dateRange: { preset: "30d" } }));
  for (const f of agent.fields.filter(f => f.type === "choice").slice(0, 2))
    out.push(mk({ type: "bar", title: lbl(`${f.label} breakdown`), source, metric: "count_calls", groupBy: "field", fieldKey: f.key, dateRange: { preset: "30d" } }));
  out.push(mk({ type: "outcome_breakdown", title: "Outcomes", source, metric: "count_calls", dateRange: { preset: "30d" } }));
  out.push(mk({ type: "recent_calls", title: "Recent calls", source, dateRange: { preset: "7d" } }));
  return layoutWidgets(out);
}

export interface CreateDefaultOptions { ownerId?: string | null; agentId?: string; name?: string; isHome?: boolean }

export async function insertDashboard(pool: Pool, tenantId: string, d: { name: string; agentId: string | null; isHome: boolean; ownerId: string | null }, specs: WidgetSpec[]) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const id = (await client.query(
      "insert into dashboards (tenant_id, agent_id, name, is_home, owner_id) values ($1, $2, $3, $4, $5) returning id",
      [tenantId, d.agentId, d.name, d.isHome, d.ownerId])).rows[0].id as string;
    for (const s of specs) {
      const wid = randomUUID();
      await client.query("insert into dashboard_widgets (id, tenant_id, dashboard_id, config, layout) values ($1, $2, $3, $4::jsonb, $5::jsonb)",
        [wid, tenantId, id, JSON.stringify(s.config), JSON.stringify({ i: wid, ...s.layout })]);
    }
    await client.query("commit");
    return id;
  } catch (e) { await client.query("rollback"); throw e; } finally { client.release(); }
}

/**
 * Creates the tenant's home dashboard from its business category's default (DB row first, then code default),
 * or a starter dashboard for one agent. Widgets that need data fields the tenant does not have are skipped.
 */
export async function createDefaultDashboard(pool: Pool, tenantId: string, opts: CreateDefaultOptions = {}): Promise<{ dashboardId: string; widgetCount: number }> {
  let specs: WidgetSpec[]; let name: string;
  let fieldKeys: Set<string>;
  if (opts.agentId) {
    const a = (await pool.query("select id, name from agents where id = $1 and tenant_id = $2", [opts.agentId, tenantId])).rows[0];
    if (!a) throw new Error("Agent not found for this tenant");
    const f = (await pool.query("select key, label, type, options from collect_fields where tenant_id = $1 and agent_id = $2 order by sort_order", [tenantId, a.id])).rows;
    specs = starterFromFields({ id: a.id, name: a.name, fields: f });
    name = opts.name ?? `${a.name} dashboard`;
    fieldKeys = new Set(f.map(x => x.key as string));
  } else {
    const row = (await pool.query(
      "select bc.slug, bc.default_dashboard from tenants t left join business_categories bc on bc.id = t.category_id where t.id = $1", [tenantId])).rows[0];
    if (!row) throw new Error("Tenant not found");
    const stored = parseStoredDefault(row.default_dashboard);
    specs = stored.length ? stored : layoutWidgets(categoryDefaultWidgets(row.slug));
    name = opts.name ?? "Home";
    fieldKeys = new Set((await pool.query("select distinct key from collect_fields where tenant_id = $1", [tenantId])).rows.map(r => r.key as string));
  }
  const usable = specs.filter(s => requiredFieldKeys(s.config).every(k => fieldKeys.has(k)));
  const repacked = layoutWidgets(usable.map(s => s.config));
  const id = await insertDashboard(pool, tenantId, { name, agentId: opts.agentId ?? null, isHome: opts.isHome ?? !opts.agentId, ownerId: opts.ownerId ?? null }, repacked);
  return { dashboardId: id, widgetCount: repacked.length };
}
