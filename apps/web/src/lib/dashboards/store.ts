import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { LayoutItem, parseWidgetConfig, type WidgetConfig } from "@botbricks/core";
import { defaultSize, validateWidgetConfig, type Queryable } from "@botbricks/dashboards";

/**
 * Tenant-scoped persistence for dashboards. EVERY query filters on tenant_id; the tenant id must come from getSession().
 * Callers (server actions) are responsible for the role check (requireWrite) before calling a mutating function.
 */
export type Db = Queryable;
export type Role = "tenant_admin" | "agent_manager" | "viewer";

export interface DashboardRow {
  id: string; name: string; agent_id: string | null; branch_id: string | null; is_home: boolean; shared: boolean; share_token: string | null; owner_id: string | null;
}
export interface WidgetRow { id: string; config: WidgetConfig; layout: z.infer<typeof LayoutItem> }
export interface SavedViewRow { id: string; name: string; role_default: Role | null; dashboard_id: string | null; state: SavedViewState }

const UUID = z.string().uuid();
export const SavedViewState = z.object({ branchId: UUID.optional() }).strict();
export type SavedViewState = z.infer<typeof SavedViewState>;

export class StoreError extends Error { constructor(m: string) { super(m); this.name = "StoreError"; } }

const COLS = "id, name, agent_id, branch_id, is_home, shared, share_token, owner_id";

export async function listDashboards(db: Db, tenantId: string): Promise<DashboardRow[]> {
  return (await db.query(`select ${COLS} from dashboards where tenant_id = $1 order by is_home desc, agent_id nulls first, created_at`, [tenantId])).rows as DashboardRow[];
}

export async function getDashboard(db: Db, tenantId: string, id: string): Promise<{ dashboard: DashboardRow; widgets: WidgetRow[] } | null> {
  if (!UUID.safeParse(id).success) return null;
  const d = (await db.query(`select ${COLS} from dashboards where id = $1 and tenant_id = $2`, [id, tenantId])).rows[0] as DashboardRow | undefined;
  if (!d) return null;
  return { dashboard: d, widgets: await listWidgets(db, tenantId, id) };
}

/** Read-only share link: only resolves inside the tenant that owns the dashboard. */
export async function getSharedDashboard(db: Db, tenantId: string, token: string) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  const d = (await db.query(`select ${COLS} from dashboards where share_token = $1 and shared = true and tenant_id = $2`, [token, tenantId])).rows[0] as DashboardRow | undefined;
  return d ? { dashboard: d, widgets: await listWidgets(db, tenantId, d.id) } : null;
}

async function listWidgets(db: Db, tenantId: string, dashboardId: string): Promise<WidgetRow[]> {
  const rows = (await db.query("select id, config, layout from dashboard_widgets where dashboard_id = $1 and tenant_id = $2 order by (layout->>'y')::int, (layout->>'x')::int", [dashboardId, tenantId])).rows;
  return rows.flatMap(r => {
    const c = parseWidgetConfig(r.config); const l = LayoutItem.safeParse(r.layout);
    return c.success && l.success ? [{ id: r.id as string, config: c.data, layout: l.data }] : []; // never render a stored config that no longer validates
  });
}

/** Home resolution: saved default for the viewer's role, then the tenant home flag, then the first dashboard. */
export async function resolveHomeDashboardId(db: Db, tenantId: string, role: Role): Promise<string | null> {
  const r = (await db.query(
    `select coalesce(
       (select sv.dashboard_id from saved_views sv join dashboards d on d.id = sv.dashboard_id and d.tenant_id = sv.tenant_id where sv.tenant_id = $1 and sv.role_default = $2::member_role limit 1),
       (select id from dashboards where tenant_id = $1 and is_home and agent_id is null order by created_at limit 1),
       (select id from dashboards where tenant_id = $1 order by created_at limit 1)) as id`, [tenantId, role])).rows[0];
  return r?.id ?? null;
}

async function assertOwned(db: Db, table: "agents" | "branches", tenantId: string, id: string) {
  if (!UUID.safeParse(id).success) throw new StoreError("Invalid id");
  if (!(await db.query(`select 1 from ${table} where id = $1 and tenant_id = $2`, [id, tenantId])).rows.length) throw new StoreError(`${table.slice(0, -1)} not found`);
}

const Name = z.string().trim().min(1).max(120);

export async function createDashboard(db: Db, tenantId: string, ownerId: string, input: { name: string; agentId?: string | null; branchId?: string | null }): Promise<string> {
  const name = Name.parse(input.name);
  if (input.agentId) await assertOwned(db, "agents", tenantId, input.agentId);
  if (input.branchId) await assertOwned(db, "branches", tenantId, input.branchId);
  return (await db.query("insert into dashboards (tenant_id, agent_id, branch_id, name, owner_id) values ($1, $2, $3, $4, $5) returning id",
    [tenantId, input.agentId ?? null, input.branchId ?? null, name, ownerId])).rows[0].id;
}

export async function duplicateDashboard(db: Db, tenantId: string, ownerId: string, id: string): Promise<string> {
  const r = await db.query(
    `with d as (
       insert into dashboards (tenant_id, agent_id, branch_id, name, owner_id)
       select tenant_id, agent_id, branch_id, left(name, 110) || ' (copy)', $3 from dashboards where id = $1 and tenant_id = $2 returning id),
     src as (select gen_random_uuid() as nid, w.* from dashboard_widgets w where w.dashboard_id = $1 and w.tenant_id = $2),
     ins as (insert into dashboard_widgets (id, tenant_id, dashboard_id, config, layout)
       select src.nid, src.tenant_id, d.id, src.config, jsonb_set(src.layout, '{i}', to_jsonb(src.nid::text)) from src, d returning 1)
     select id from d`, [id, tenantId, ownerId]);
  if (!r.rows[0]) throw new StoreError("Dashboard not found");
  return r.rows[0].id;
}

export async function renameDashboard(db: Db, tenantId: string, id: string, name: string) {
  const r = await db.query("update dashboards set name = $3 where id = $1 and tenant_id = $2 returning id", [id, tenantId, Name.parse(name)]);
  if (!r.rows.length) throw new StoreError("Dashboard not found");
}
export async function deleteDashboard(db: Db, tenantId: string, id: string) {
  await db.query("delete from dashboards where id = $1 and tenant_id = $2", [id, tenantId]);
}

/** Validates against the tenant (field keys, agent/campaign ownership) via the same layer that will run it. */
export async function addWidget(db: Db, tenantId: string, dashboardId: string, config: unknown): Promise<string> {
  const cfg = await validateWidgetConfig(db, tenantId, config);
  if (!(await db.query("select 1 from dashboards where id = $1 and tenant_id = $2", [dashboardId, tenantId])).rows.length) throw new StoreError("Dashboard not found");
  const bottom = (await db.query("select coalesce(max((layout->>'y')::int + (layout->>'h')::int), 0) as y from dashboard_widgets where dashboard_id = $1 and tenant_id = $2", [dashboardId, tenantId])).rows[0].y as number;
  const id = randomUUID(); const { w, h } = defaultSize(cfg.type);
  await db.query("insert into dashboard_widgets (id, tenant_id, dashboard_id, config, layout) values ($1, $2, $3, $4::jsonb, $5::jsonb)",
    [id, tenantId, dashboardId, JSON.stringify(cfg), JSON.stringify({ i: id, x: 0, y: Number(bottom), w, h })]);
  return id;
}

export async function updateWidget(db: Db, tenantId: string, dashboardId: string, widgetId: string, config: unknown) {
  const cfg = await validateWidgetConfig(db, tenantId, config);
  const r = await db.query("update dashboard_widgets set config = $4::jsonb where id = $1 and dashboard_id = $2 and tenant_id = $3 returning id", [widgetId, dashboardId, tenantId, JSON.stringify(cfg)]);
  if (!r.rows.length) throw new StoreError("Widget not found");
}

export async function removeWidget(db: Db, tenantId: string, dashboardId: string, widgetId: string) {
  await db.query("delete from dashboard_widgets where id = $1 and dashboard_id = $2 and tenant_id = $3", [widgetId, dashboardId, tenantId]);
}

export async function saveLayout(db: Db, tenantId: string, dashboardId: string, items: unknown) {
  const parsed = z.array(LayoutItem).max(100).parse(items);
  for (const it of parsed) {
    await db.query("update dashboard_widgets set layout = $4::jsonb where id::text = $1 and dashboard_id = $2 and tenant_id = $3",
      [it.i, dashboardId, tenantId, JSON.stringify({ i: it.i, x: it.x, y: it.y, w: it.w, h: it.h })]);
  }
}

export async function setShared(db: Db, tenantId: string, id: string, on: boolean): Promise<string | null> {
  const token = on ? randomBytes(24).toString("base64url") : null;
  const r = await db.query("update dashboards set shared = $3, share_token = $4 where id = $1 and tenant_id = $2 returning id", [id, tenantId, on, token]);
  if (!r.rows.length) throw new StoreError("Dashboard not found");
  return token;
}

export async function setHome(db: Db, tenantId: string, id: string) {
  const d = (await db.query("select agent_id from dashboards where id = $1 and tenant_id = $2", [id, tenantId])).rows[0];
  if (!d) throw new StoreError("Dashboard not found");
  if (d.agent_id) throw new StoreError("Per-agent dashboards cannot be the tenant home");
  await db.query("update dashboards set is_home = (id = $1) where tenant_id = $2 and agent_id is null", [id, tenantId]);
}

export async function setRoleDefault(db: Db, tenantId: string, dashboardId: string, role: Role) {
  if (!["tenant_admin", "agent_manager", "viewer"].includes(role)) throw new StoreError("Invalid role");
  if (!(await db.query("select 1 from dashboards where id = $1 and tenant_id = $2", [dashboardId, tenantId])).rows.length) throw new StoreError("Dashboard not found");
  await db.query("delete from saved_views where tenant_id = $1 and role_default = $2::member_role", [tenantId, role]);
  await db.query("insert into saved_views (tenant_id, dashboard_id, name, role_default, state) values ($1, $2, $3, $4::member_role, '{}')", [tenantId, dashboardId, `Default for ${role}`, role]);
}

export async function listSavedViews(db: Db, tenantId: string, dashboardId: string): Promise<SavedViewRow[]> {
  return (await db.query("select id, name, role_default, dashboard_id, state from saved_views where tenant_id = $1 and dashboard_id = $2 and role_default is null order by name", [tenantId, dashboardId])).rows as SavedViewRow[];
}
export async function saveView(db: Db, tenantId: string, dashboardId: string, name: string, state: unknown) {
  const s = SavedViewState.parse(state);
  if (s.branchId) await assertOwned(db, "branches", tenantId, s.branchId);
  if (!(await db.query("select 1 from dashboards where id = $1 and tenant_id = $2", [dashboardId, tenantId])).rows.length) throw new StoreError("Dashboard not found");
  await db.query("insert into saved_views (tenant_id, dashboard_id, name, state) values ($1, $2, $3, $4::jsonb)", [tenantId, dashboardId, Name.parse(name), JSON.stringify(s)]);
}
export async function deleteView(db: Db, tenantId: string, viewId: string) {
  await db.query("delete from saved_views where id = $1 and tenant_id = $2 and role_default is null", [viewId, tenantId]);
}

export async function listBranches(db: Db, tenantId: string) {
  return (await db.query("select id, name from branches where tenant_id = $1 order by name", [tenantId])).rows as { id: string; name: string }[];
}
/** Branch id from a query string: ignored unless it belongs to the tenant. */
export async function validBranch(db: Db, tenantId: string, raw: string | undefined): Promise<string | undefined> {
  if (!raw || !UUID.safeParse(raw).success) return undefined;
  return (await db.query("select 1 from branches where id = $1 and tenant_id = $2", [raw, tenantId])).rows.length ? raw : undefined;
}
