import pg from "pg";
import { randomUUID as uuid } from "node:crypto";
import type { Ctx } from "../../src/lib/campaigns/common";

export const DB = "botbricks_campaigns_test";
export const pool = new pg.Pool({ host: "localhost", user: "postgres", password: process.env.PGPASSWORD ?? "postgres", database: DB });

export interface Tenant { t: string; admin: Ctx; manager: Ctx; viewer: Ctx; agent: string; productId: string; adminId: string }

/** A tenant with calling entitlement, wallet, one active agent (v1 + two collect fields) and an admin/manager/viewer membership. */
export async function mkTenant(o: { balance?: number; maxConcurrent?: number; exports?: boolean; credit?: number } = {}): Promise<Tenant> {
  const t = uuid();
  const productId = (await pool.query("select id from products where slug='calling'")).rows[0].id as string;
  await pool.query("insert into tenants(id,name,exports_enabled) values ($1,'Test School',$2)", [t, o.exports ?? true]);
  await pool.query("insert into entitlements(tenant_id,product_id,max_active_agents,max_users,max_concurrent) values ($1,$2,3,5,$3)", [t, productId, o.maxConcurrent ?? 5]);
  await pool.query("insert into wallets(tenant_id,balance_paise,credit_limit_paise) values ($1,$2,$3)", [t, o.balance ?? 1_000_000, o.credit ?? 0]);
  const agent = (await pool.query("insert into agents(tenant_id,product_id,name,status,current_version) values ($1,$2,'Fees','active',2) returning id", [t, productId])).rows[0].id as string;
  for (const v of [1, 2]) await pool.query("insert into agent_versions(tenant_id,agent_id,version,config) values ($1,$2,$3,'{}')", [t, agent, v]);
  await pool.query("insert into collect_fields(tenant_id,agent_id,key,label,type,sort_order) values ($1,$2,'promise_date','Promise date','date',0),($1,$2,'already_paid','Already paid','yes_no',1)", [t, agent]);
  const ids = { admin: uuid(), manager: uuid(), viewer: uuid() };
  for (const [role, id] of Object.entries(ids)) {
    await pool.query("insert into memberships(tenant_id,user_id,role) values ($1,$2,$3)", [t, id, role === "admin" ? "tenant_admin" : role === "manager" ? "agent_manager" : "viewer"]);
    await pool.query("insert into profiles(user_id,full_name,email) values ($1,$2,$3)", [id, `${role} user`, `${role}-${id.slice(0, 6)}@example.com`]);
  }
  return {
    t, agent, productId, adminId: ids.admin,
    admin: { tenantId: t, userId: ids.admin, role: "tenant_admin" }, manager: { tenantId: t, userId: ids.manager, role: "agent_manager" }, viewer: { tenantId: t, userId: ids.viewer, role: "viewer" },
  };
}

export async function mkList(t: string, phones: { name?: string; phone: string; tags?: string[] }[]): Promise<string> {
  const list = (await pool.query("insert into contact_lists(tenant_id,name) values ($1,'L') returning id", [t])).rows[0].id as string;
  for (const [i, p] of phones.entries()) await pool.query("insert into contacts(tenant_id,list_id,name,phone,tags) values ($1,$2,$3,$4,$5)", [t, list, p.name ?? `P${i}`, p.phone, p.tags ?? []]);
  return list;
}

export const phone = (i: number) => `+9190000${String(i).padStart(5, "0")}`;

/** Insert a finished call (+ transcript, extracted values) for a campaign contact. */
export async function mkCall(s: Tenant, o: { campaign?: string; cc?: string; contact?: string; status?: string; outcome?: string | null; values?: Record<string, unknown> | null; at?: string; duration?: number; sentiment?: number }) {
  const id = uuid();
  await pool.query(`insert into conversations(id,tenant_id,product_id,channel,agent_id,agent_version,campaign_id,campaign_contact_id,contact_id,direction,status,outcome,sentiment,duration_sec,summary,started_at,created_at,processed_at)
    values ($1,$2,$3,'voice',$4,2,$5,$6,$7,'outbound',$8,$9,$10,$11,'Parent will pay on Friday',$12,$12,$12)`,
    [id, s.t, s.productId, s.agent, o.campaign ?? null, o.cc ?? null, o.contact ?? null, o.status ?? "completed", o.outcome ?? "Promised to pay", o.sentiment ?? 0.5, o.duration ?? 61, o.at ?? new Date().toISOString()]);
  await pool.query("insert into transcripts(tenant_id,conversation_id,turns) values ($1,$2,$3)", [s.t, id, JSON.stringify([{ role: "agent", text: "Hello", at: "t" }, { role: "user", text: "Hi", at: "t" }])]);
  if (o.values !== null) await pool.query(`insert into extracted_results(tenant_id,conversation_id,agent_id,"values") values ($1,$2,$3,$4)`, [s.t, id, s.agent, JSON.stringify(o.values ?? { promise_date: "2026-12-11", already_paid: "yes" })]);
  return id;
}
