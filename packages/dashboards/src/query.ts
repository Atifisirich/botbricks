import { parseWidgetConfig, type WidgetConfig } from "@botbricks/core";
import { resolveDateRange } from "./dates";

/**
 * The ONE tenant-scoped data layer. Hand-built widgets, the AI builder and ask-your-data all go through runWidgetQuery.
 * Rules enforced here (see tests):
 *  - the config is re-validated (strict zod) on every call; nothing arrives here unchecked
 *  - tenant_id = $1 is in every statement, and every join repeats the tenant condition
 *  - every value (incl. JSON field keys) is a bind parameter; SQL text is built only from constants in this file
 *  - columns/fields are whitelisted: fixed column map, or keys found in THIS tenant's collect_fields
 *  - referenced agents/campaigns/channels/branches must belong to the tenant or the call throws
 */

export interface Queryable { query(text: string, values?: unknown[]): Promise<{ rows: any[] }> }
export interface QueryOptions {
  now?: Date;
  /** Dashboard-level scope: per-agent dashboard / branch filter. Validated against the tenant. */
  scope?: { agentId?: string; branchId?: string };
  /** Branch-level access of the viewing member (memberships.branch_ids). Non-empty = only rows of these branches; ALWAYS applied server-side, parameterized. */
  branchIds?: readonly string[];
}
export type Unit = "count" | "minutes" | "seconds" | "rupees" | "score" | "percent" | "number";
export interface WidgetResult {
  type: WidgetConfig["type"];
  unit: Unit;
  /** Scalar for single-number widgets (kpi / ungrouped); null if no data. */
  value: number | null;
  /** Grouped / tabular rows. Grouped widgets use { label, value }. */
  rows: Record<string, unknown>[];
  range: { from: string; to: string };
}

export class WidgetQueryError extends Error {
  constructor(message: string) { super(message); this.name = "WidgetQueryError"; }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IST = "Asia/Kolkata";
/** Outcomes (lowercased) that count as a conversion when no yes/no field is chosen. */
export const CONVERSION_OUTCOMES = ["interested", "visit booked", "promised to pay", "already paid", "confirmed", "attending", "converted", "shortlist", "booked"];
const TRUTHY = ["yes", "true", "1", "y"];

interface Col { sql: string; kind: "text" | "number" | "uuid" }
/** Fixed whitelist of filterable columns. Key = name a filter may use. */
const FILTER_COLUMNS: Record<string, Col> = {
  status: { sql: "c.status::text", kind: "text" },
  outcome: { sql: "c.outcome", kind: "text" },
  channel: { sql: "c.channel", kind: "text" },
  direction: { sql: "c.direction", kind: "text" },
  provider: { sql: "c.provider", kind: "text" },
  sentiment: { sql: "c.sentiment", kind: "number" },
  duration_sec: { sql: "c.duration_sec", kind: "number" },
  cost_paise: { sql: "u.amount_paise", kind: "number" },
  agent_id: { sql: "c.agent_id", kind: "uuid" },
  campaign_id: { sql: "c.campaign_id", kind: "uuid" },
  branch_id: { sql: "coalesce(c.branch_id, a.branch_id)", kind: "uuid" },
};
export const FILTER_COLUMN_NAMES = Object.keys(FILTER_COLUMNS);

const TS = "coalesce(c.started_at, c.created_at)";
const FROM = `from conversations c
  left join extracted_results er on er.conversation_id = c.id and er.tenant_id = c.tenant_id
  left join agents a on a.id = c.agent_id and a.tenant_id = c.tenant_id
  left join campaigns ca on ca.id = c.campaign_id and ca.tenant_id = c.tenant_id
  left join branches b on b.id = coalesce(c.branch_id, a.branch_id) and b.tenant_id = c.tenant_id
  left join usage_records u on u.conversation_id = c.id and u.tenant_id = c.tenant_id and u.product_id = c.product_id`;

class Params {
  readonly values: unknown[] = [];
  add(v: unknown): string { this.values.push(v); return `$${this.values.length}`; }
}

type FieldTypes = Map<string, string>;

function fieldText(key: string, p: Params): string { return `(er."values" ->> ${p.add(key)}::text)`; }
function fieldNumber(key: string, p: Params): string {
  const t = fieldText(key, p);
  return String.raw`(case when ${t} ~ '^-?[0-9]+(\.[0-9]+)?$' then ${t}::numeric end)`;
}

function assertTenantId(tenantId: string) { if (!UUID_RE.test(tenantId)) throw new WidgetQueryError("Invalid tenant"); }

async function loadFieldTypes(db: Queryable, tenantId: string, agentId: string | undefined): Promise<FieldTypes> {
  const rows = agentId
    ? (await db.query("select key, type from collect_fields where tenant_id = $1 and agent_id = $2", [tenantId, agentId])).rows
    : (await db.query("select key, type from collect_fields where tenant_id = $1", [tenantId])).rows;
  const m: FieldTypes = new Map();
  for (const r of rows) if (!m.has(r.key)) m.set(r.key, r.type);
  return m;
}

async function ownedBy(db: Queryable, table: "agents" | "campaigns" | "branches", tenantId: string, id: string): Promise<boolean> {
  if (!UUID_RE.test(id)) throw new WidgetQueryError(`Invalid ${table.slice(0, -1)} id`);
  // table is one of three constants (type-restricted), never user input
  const r = await db.query(`select 1 from ${table} where id = $1 and tenant_id = $2`, [id, tenantId]);
  return r.rows.length > 0;
}

interface Plan {
  where: string[];
  params: Params;
  fields: FieldTypes;
  range: { from: Date; to: Date };
}

/** Validate config references against the tenant and build the WHERE clause (tenant_id = $1 first). */
async function plan(db: Queryable, tenantId: string, cfg: WidgetConfig, opts: QueryOptions): Promise<Plan> {
  const params = new Params();
  const where: string[] = [];
  where.push(`c.tenant_id = ${params.add(tenantId)}::uuid`);
  let agentScope: string | undefined;

  const { source } = cfg;
  if (source.kind === "agent" && source.id) {
    if (!(await ownedBy(db, "agents", tenantId, source.id))) throw new WidgetQueryError("Agent not found for this tenant");
    where.push(`c.agent_id = ${params.add(source.id)}::uuid`); agentScope = source.id;
  } else if (source.kind === "campaign" && source.id) {
    if (!(await ownedBy(db, "campaigns", tenantId, source.id))) throw new WidgetQueryError("Campaign not found for this tenant");
    where.push(`c.campaign_id = ${params.add(source.id)}::uuid`);
  } else if (source.kind === "channel" && source.id) {
    if (!UUID_RE.test(source.id)) throw new WidgetQueryError("Invalid channel id");
    const ch = (await db.query("select product_id, provider from channels where id = $1 and tenant_id = $2", [source.id, tenantId])).rows[0];
    if (!ch) throw new WidgetQueryError("Channel not found for this tenant");
    where.push(`c.product_id = ${params.add(ch.product_id)}::uuid`, `c.provider = ${params.add(ch.provider)}::text`);
  }

  if (opts.scope?.agentId) {
    if (!(await ownedBy(db, "agents", tenantId, opts.scope.agentId))) throw new WidgetQueryError("Agent not found for this tenant");
    where.push(`c.agent_id = ${params.add(opts.scope.agentId)}::uuid`); agentScope = opts.scope.agentId;
  }
  const restricted = opts.branchIds && opts.branchIds.length > 0 ? opts.branchIds : null;
  if (restricted) where.push(`coalesce(c.branch_id, a.branch_id) = any(${params.add([...restricted])}::uuid[])`);
  if (opts.scope?.branchId) {
    if (restricted && !restricted.includes(opts.scope.branchId)) throw new WidgetQueryError("Branch not found for this tenant");
    if (!(await ownedBy(db, "branches", tenantId, opts.scope.branchId))) throw new WidgetQueryError("Branch not found for this tenant");
    where.push(`coalesce(c.branch_id, a.branch_id) = ${params.add(opts.scope.branchId)}::uuid`);
  }

  // Field keys: only keys that exist as collect_fields of this tenant (narrowed to the agent when the scope is one agent).
  const fields = await loadFieldTypes(db, tenantId, agentScope);
  if (cfg.fieldKey && !fields.has(cfg.fieldKey)) throw new WidgetQueryError(`Unknown field "${cfg.fieldKey}"`);

  let range: { from: Date; to: Date };
  try { range = resolveDateRange(cfg.dateRange, opts.now); } catch (e) { throw new WidgetQueryError((e as Error).message); }
  where.push(`${TS} >= ${params.add(range.from.toISOString())}::timestamptz`, `${TS} < ${params.add(range.to.toISOString())}::timestamptz`);

  for (const f of cfg.filters) where.push(await filterSql(db, tenantId, f, fields, params));
  return { where, params, fields, range };
}

async function filterSql(db: Queryable, tenantId: string, f: WidgetConfig["filters"][number], fields: FieldTypes, p: Params): Promise<string> {
  const col = Object.prototype.hasOwnProperty.call(FILTER_COLUMNS, f.field) ? FILTER_COLUMNS[f.field] : undefined;
  const isIn = f.op === "in";
  if (isIn !== Array.isArray(f.value)) throw new WidgetQueryError(`Filter "${f.field}": "in" needs a list and other operators need a single value`);
  const values: (string | number | boolean)[] = Array.isArray(f.value) ? f.value : [f.value];
  if (values.length === 0 || values.length > 50) throw new WidgetQueryError(`Filter "${f.field}": 1-50 values required`);

  if (col) {
    if (col.kind === "uuid") {
      if (!["eq", "neq", "in"].includes(f.op)) throw new WidgetQueryError(`Filter "${f.field}": only eq/neq/in allowed`);
      for (const v of values) {
        if (typeof v !== "string" || !UUID_RE.test(v)) throw new WidgetQueryError(`Filter "${f.field}": invalid id`);
      }
      // ids of other tenants simply match nothing because c.tenant_id = $1 is always applied
      return isIn ? `${col.sql} = any(${p.add(values)}::uuid[])` : `${cmp(col.sql, f.op, p.add(values[0]) + "::uuid")}`;
    }
    if (col.kind === "number") {
      const nums = values.map(v => Number(v));
      if (nums.some(n => !Number.isFinite(n))) throw new WidgetQueryError(`Filter "${f.field}": numeric value required`);
      return isIn ? `${col.sql} = any(${p.add(nums)}::numeric[])` : cmp(col.sql, f.op, p.add(nums[0]) + "::numeric");
    }
    const strs = values.map(String);
    return isIn ? `${col.sql}::text = any(${p.add(strs)}::text[])` : cmp(`${col.sql}::text`, f.op, p.add(strs[0]) + "::text", true);
  }
  if (!fields.has(f.field)) throw new WidgetQueryError(`Unknown filter field "${f.field}"`);
  // custom data field (JSON value). Numeric comparisons use the safe numeric cast.
  if (["gt", "gte", "lt", "lte"].includes(f.op)) {
    const n = Number(values[0]);
    if (!Number.isFinite(n)) throw new WidgetQueryError(`Filter "${f.field}": numeric value required`);
    return cmp(fieldNumber(f.field, p), f.op, p.add(n) + "::numeric");
  }
  const strs = values.map(String);
  const t = fieldText(f.field, p);
  return isIn ? `${t} = any(${p.add(strs)}::text[])` : cmp(t, f.op, p.add(strs[0]) + "::text", true);
}

const OPS: Record<string, string> = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" };
function cmp(lhs: string, op: string, rhs: string, nullSafeText = false): string {
  const sym = OPS[op]; if (!sym) throw new WidgetQueryError(`Unsupported operator "${op}"`);
  // neq on text treats missing as empty so "field != ''" means "field is present"
  return op === "neq" && nullSafeText ? `coalesce(${lhs}, '') <> ${rhs}` : `${lhs} ${sym} ${rhs}`;
}

interface Measure { sql: string; unit: Unit }
function measure(cfg: WidgetConfig, fields: FieldTypes, p: Params): Measure {
  const connected = "c.status = 'completed'";
  const r2 = (x: string) => `round((${x})::numeric, 2)`;
  switch (cfg.metric) {
    case "count_calls": return { sql: "count(*)", unit: "count" };
    case "count_connected": return { sql: `count(*) filter (where ${connected})`, unit: "count" };
    case "sum_minutes": return { sql: r2(`coalesce(sum(c.duration_sec) filter (where ${connected}), 0) / 60.0`), unit: "minutes" };
    case "avg_duration": return { sql: r2(`avg(c.duration_sec) filter (where ${connected} and c.duration_sec > 0)`), unit: "seconds" };
    case "sum_cost": return { sql: r2("coalesce(sum(u.amount_paise), 0) / 100.0"), unit: "rupees" };
    case "avg_sentiment": return { sql: r2("avg(c.sentiment)"), unit: "score" };
    case "count_field_value": return { sql: `count(*) filter (where coalesce(${fieldText(need(cfg), p)}, '') <> '')`, unit: "count" };
    case "sum_field": numericField(cfg, fields); return { sql: r2(`sum(${fieldNumber(need(cfg), p)})`), unit: "number" };
    case "avg_field": numericField(cfg, fields); return { sql: r2(`avg(${fieldNumber(need(cfg), p)})`), unit: "number" };
    case "conversion_rate": return { sql: r2(`100.0 * count(*) filter (where ${conversionPredicate(cfg, p)}) / nullif(count(*) filter (where ${connected}), 0)`), unit: "percent" };
  }
}
function need(cfg: WidgetConfig): string { if (!cfg.fieldKey) throw new WidgetQueryError("fieldKey required"); return cfg.fieldKey; }
function numericField(cfg: WidgetConfig, fields: FieldTypes) {
  const t = fields.get(need(cfg));
  if (t !== "number" && t !== "rating") throw new WidgetQueryError(`Field "${cfg.fieldKey}" is not numeric`);
}
function conversionPredicate(cfg: WidgetConfig, p: Params): string {
  return cfg.fieldKey
    ? `lower(${fieldText(cfg.fieldKey, p)}) = any(${p.add(TRUTHY)}::text[])`
    : `lower(c.outcome) = any(${p.add(CONVERSION_OUTCOMES)}::text[])`;
}

function groupExpr(cfg: WidgetConfig, groupBy: WidgetConfig["groupBy"], p: Params): { sql: string; ordered: "key" | "value" } {
  const local = `(${TS} at time zone '${IST}')`;
  switch (groupBy) {
    case "day": return { sql: `to_char(${local}::date, 'YYYY-MM-DD')`, ordered: "key" };
    case "week": return { sql: `to_char(date_trunc('week', ${local})::date, 'YYYY-MM-DD')`, ordered: "key" };
    case "month": return { sql: `to_char(date_trunc('month', ${local})::date, 'YYYY-MM')`, ordered: "key" };
    case "agent": return { sql: "coalesce(a.name, '(unknown)')", ordered: "value" };
    case "campaign": return { sql: "coalesce(ca.name, '(no campaign)')", ordered: "value" };
    case "branch": return { sql: "coalesce(b.name, '(no branch)')", ordered: "value" };
    case "outcome": return { sql: "coalesce(c.outcome, '(none)')", ordered: "value" };
    case "channel": return { sql: "c.channel", ordered: "value" };
    case "field": return { sql: `coalesce(nullif(${fieldText(need(cfg), p)}, ''), '(blank)')`, ordered: "value" };
    case "none": throw new WidgetQueryError("no grouping");
  }
}

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** Effective grouping: some widget types imply one. */
function effectiveGroup(cfg: WidgetConfig): WidgetConfig["groupBy"] {
  switch (cfg.type) {
    case "outcome_breakdown": return "outcome";
    case "branch_map": return "branch";
    case "leaderboard": return cfg.groupBy === "none" ? "agent" : cfg.groupBy;
    case "line": return cfg.groupBy === "none" ? "day" : cfg.groupBy;
    case "pie": case "donut": case "bar": return cfg.groupBy === "none" ? "outcome" : cfg.groupBy;
    default: return cfg.groupBy;
  }
}

export async function runWidgetQuery(db: Queryable, tenantId: string, config: unknown, opts: QueryOptions = {}): Promise<WidgetResult> {
  assertTenantId(tenantId);
  const parsed = parseWidgetConfig(config);
  if (!parsed.success) throw new WidgetQueryError(`Invalid widget config: ${parsed.error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  const cfg = parsed.data;
  const pl = await plan(db, tenantId, cfg, opts);
  const range = { from: pl.range.from.toISOString(), to: pl.range.to.toISOString() };
  const base = { type: cfg.type, range };
  const whereSql = `where ${pl.where.join("\n    and ")}`;

  switch (cfg.type) {
    case "note": return { ...base, unit: "number", value: null, rows: [] };
    case "wallet_meter": return walletMeter(db, tenantId, cfg, pl, base);
    case "recent_calls": return recent(db, pl, whereSql, base);
    case "table": if (cfg.groupBy === "none") return recent(db, pl, whereSql, base); break;
    case "funnel": {
      const sql = `select count(*) as calls, count(*) filter (where c.status = 'completed') as connected,
        count(*) filter (where ${conversionPredicate(cfg, pl.params)}) as converted ${FROM} ${whereSql}`;
      const r = (await db.query(sql, pl.params.values)).rows[0] ?? {};
      return { ...base, unit: "count", value: num(r.calls), rows: [{ label: "Calls", value: num(r.calls) }, { label: "Connected", value: num(r.connected) }, { label: "Converted", value: num(r.converted) }] };
    }
    default: break;
  }

  const m = measure(cfg, pl.fields, pl.params);
  const group = effectiveGroup(cfg);
  if (group === "none") {
    const r = (await db.query(`select ${m.sql} as value ${FROM} ${whereSql}`, pl.params.values)).rows[0];
    return { ...base, unit: m.unit, value: num(r?.value), rows: [] };
  }
  const g = groupExpr(cfg, group, pl.params);
  const order = g.ordered === "key" ? "1 asc" : "2 desc nulls last, 1 asc";
  const sql = `select ${g.sql} as label, ${m.sql} as value ${FROM} ${whereSql} group by 1 order by ${order} limit 100`;
  let rows: Record<string, unknown>[] = (await db.query(sql, pl.params.values)).rows.map(r => ({ label: r.label, value: num(r.value) }));
  if (cfg.type === "branch_map") rows = await withCoordinates(db, tenantId, rows);
  const total = rows.reduce<number>((s, r) => s + ((r.value as number | null) ?? 0), 0);
  return { ...base, unit: m.unit, value: rows.length === 1 ? (rows[0]?.value as number | null) ?? null : total, rows };
}

async function withCoordinates(db: Queryable, tenantId: string, rows: Record<string, unknown>[]) {
  const b = (await db.query("select name, city, lat, lng from branches where tenant_id = $1", [tenantId])).rows;
  return rows.map(r => {
    const hit = b.find(x => x.name === r.label);
    return { ...r, city: hit?.city ?? null, lat: num(hit?.lat), lng: num(hit?.lng) };
  });
}

async function recent(db: Queryable, pl: Plan, whereSql: string, base: { type: WidgetConfig["type"]; range: { from: string; to: string } }): Promise<WidgetResult> {
  const sql = `select c.id, ${TS} as at, coalesce(a.name, '(unknown)') as agent, c.status::text as status, c.outcome, c.duration_sec, c.sentiment, left(c.summary, 240) as summary
    ${FROM} ${whereSql} order by ${TS} desc limit 25`;
  const rows = (await db.query(sql, pl.params.values)).rows.map(r => ({ ...r, at: r.at instanceof Date ? r.at.toISOString() : r.at, sentiment: num(r.sentiment) }));
  return { ...base, unit: "count", value: rows.length, rows };
}

async function walletMeter(db: Queryable, tenantId: string, cfg: WidgetConfig, pl: Plan, base: { type: WidgetConfig["type"]; range: { from: string; to: string } }): Promise<WidgetResult> {
  const w = (await db.query("select balance_paise, credit_limit_paise, low_threshold_paise from wallets where tenant_id = $1", [tenantId])).rows[0];
  const e = (await db.query("select coalesce(sum(bundled_remaining), 0) as bundled from entitlements where tenant_id = $1", [tenantId])).rows[0];
  const m = measure({ ...cfg, metric: "sum_minutes" }, pl.fields, pl.params);
  const used = (await db.query(`select ${m.sql} as value ${FROM} where ${pl.where.join(" and ")}`, pl.params.values)).rows[0];
  const balance = Number(w?.balance_paise ?? 0), low = Number(w?.low_threshold_paise ?? 0);
  return { ...base, unit: "rupees", value: balance / 100, rows: [{
    balance_paise: balance, credit_limit_paise: Number(w?.credit_limit_paise ?? 0), low_threshold_paise: low,
    bundled_minutes_remaining: Number(e?.bundled ?? 0), minutes_used: num(used?.value) ?? 0, low: balance <= low,
  }] };
}

/** Light-weight check used by the editor/AI before saving a config: same validation as a run, without returning data. */
export async function validateWidgetConfig(db: Queryable, tenantId: string, config: unknown, opts: QueryOptions = {}): Promise<WidgetConfig> {
  assertTenantId(tenantId);
  const parsed = parseWidgetConfig(config);
  if (!parsed.success) throw new WidgetQueryError(`Invalid widget config: ${parsed.error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  await plan(db, tenantId, parsed.data, opts);
  return parsed.data;
}
