import { describe, it, expect, beforeAll, afterAll } from "vitest";
import pg from "pg";
import { execSync } from "node:child_process";
import { randomUUID as uuid } from "node:crypto";

/** Security regression tests: RLS on every table, and the tables added after 0002 (invitations, webhook_deliveries, product_interest, payments). */
const DB = "botbricks_sec_test";
const base = { host: "localhost", user: "postgres", password: process.env.PGPASSWORD ?? "postgres" };
let admin: pg.Client;
const A = { t: uuid(), admin: uuid(), mgr: uuid(), viewer: uuid() };
const B = { t: uuid(), admin: uuid(), viewer: uuid() };
const SUPER = uuid();
let webhookA: string, webhookB: string;

async function as<T>(user: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ ...base, database: DB }); await c.connect();
  try {
    await c.query("begin"); await c.query("set local role authenticated");
    await c.query("select set_config('request.jwt.claim.sub', $1, true)", [user]);
    const r = await fn(c); await c.query("rollback"); return r;
  } finally { await c.end(); }
}
const denied = async (p: Promise<unknown>) => { await expect(p).rejects.toThrow(/row-level security|permission denied|platform admin/); };

beforeAll(async () => {
  execSync(`bash scripts/db-reset.sh ${DB}`, { cwd: "../..", env: { ...process.env, PGPASSWORD: base.password }, stdio: "pipe" });
  admin = new pg.Client({ ...base, database: DB }); await admin.connect();
  await admin.query("grant usage on schema public, auth to authenticated; grant all on all tables in schema public to authenticated; grant execute on all functions in schema public to authenticated");
  await admin.query("insert into platform_admins values ($1)", [SUPER]);
  for (const t of [A, B]) await admin.query("insert into tenants(id,name) values ($1,$2)", [t.t, "t" + t.t.slice(0, 6)]);
  const m = (t: string, u: string, r: string) => admin.query("insert into memberships(tenant_id,user_id,role) values ($1,$2,$3)", [t, u, r]);
  await m(A.t, A.admin, "tenant_admin"); await m(A.t, A.mgr, "agent_manager"); await m(A.t, A.viewer, "viewer");
  await m(B.t, B.admin, "tenant_admin"); await m(B.t, B.viewer, "viewer");
  webhookA = (await admin.query("insert into webhooks(tenant_id,url,secret,events) values ($1,'https://a.example.com/h','s','{conversation.completed}') returning id", [A.t])).rows[0].id;
  webhookB = (await admin.query("insert into webhooks(tenant_id,url,secret,events) values ($1,'https://b.example.com/h','s','{conversation.completed}') returning id", [B.t])).rows[0].id;
});
afterAll(async () => { await admin?.end(); });

describe("RLS is enabled on every table", () => {
  it("no base table in the schema lacks row level security", async () => {
    const r = await admin.query("select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname=current_schema() and c.relkind='r' and not c.relrowsecurity");
    expect(r.rows.map(x => x.relname)).toEqual([]);
  });
  it("every table with a tenant_id column has at least one policy or is deliberately service-role only", async () => {
    const r = await admin.query(`select c.table_name from information_schema.columns c join information_schema.tables t on t.table_name=c.table_name and t.table_schema=c.table_schema and t.table_type='BASE TABLE'
      where c.table_schema=current_schema() and c.column_name='tenant_id' and not exists (select 1 from pg_policies p where p.tablename=c.table_name and p.schemaname=c.table_schema) order by 1`);
    // Service-role-only on purpose (RLS on, no policy): authenticated users can read/write nothing.
    expect(r.rows.map(x => x.table_name)).toEqual(["api_rate_limits"]);
  });
});

describe("invitations", () => {
  let invA: string;
  beforeAll(async () => {
    invA = (await admin.query("insert into invitations(tenant_id,email,role,token_hash,expires_at) values ($1,'x@a.test','viewer','h-a', now()+interval '7 days') returning id", [A.t])).rows[0].id;
    await admin.query("insert into invitations(tenant_id,email,role,token_hash,expires_at) values ($1,'y@b.test','viewer','h-b', now()+interval '7 days')", [B.t]);
  });
  it("only the tenant's admin reads invitations (managers, viewers and other tenants see none)", async () => {
    expect((await as(A.admin, c => c.query("select token_hash from invitations"))).rows.map(r => r.token_hash)).toEqual(["h-a"]);
    expect((await as(A.mgr, c => c.query("select * from invitations"))).rowCount).toBe(0);
    expect((await as(A.viewer, c => c.query("select * from invitations"))).rowCount).toBe(0);
    expect((await as(B.admin, c => c.query("select token_hash from invitations"))).rows.map(r => r.token_hash)).toEqual(["h-b"]);
  });
  it("non-admins cannot create invitations; admins cannot create them for another tenant", async () => {
    const ins = (c: pg.Client, t: string) => c.query("insert into invitations(tenant_id,email,role,token_hash,expires_at) values ($1,'z@z.test','tenant_admin',$2, now()+interval '1 day')", [t, uuid()]);
    await denied(as(A.mgr, c => ins(c, A.t)));
    await denied(as(A.viewer, c => ins(c, A.t)));
    await denied(as(A.admin, c => ins(c, B.t)));
  });
  it("another tenant's admin cannot update or delete an invitation", async () => {
    expect((await as(B.admin, c => c.query("update invitations set role='tenant_admin' where id=$1", [invA]))).rowCount).toBe(0);
    expect((await as(B.admin, c => c.query("delete from invitations where id=$1", [invA]))).rowCount).toBe(0);
  });
});

describe("webhook_deliveries", () => {
  beforeAll(async () => {
    await admin.query("insert into webhook_deliveries(tenant_id,webhook_id,event,event_id,payload) values ($1,$2,'conversation.completed','c1','{\"a\":1}'),($3,$4,'conversation.completed','c2','{\"b\":2}')", [A.t, webhookA, B.t, webhookB]);
  });
  it("tenant admin sees only their own deliveries; manager/viewer/outsiders see none", async () => {
    expect((await as(A.admin, c => c.query("select event_id from webhook_deliveries"))).rows.map(r => r.event_id)).toEqual(["c1"]);
    expect((await as(A.mgr, c => c.query("select * from webhook_deliveries"))).rowCount).toBe(0);
    expect((await as(B.viewer, c => c.query("select * from webhook_deliveries"))).rowCount).toBe(0);
  });
  it("tenants can never write the delivery queue (no forged or replayed deliveries)", async () => {
    await denied(as(A.admin, c => c.query("insert into webhook_deliveries(tenant_id,webhook_id,event,event_id,payload) values ($1,$2,'conversation.completed','c9','{}')", [A.t, webhookA])));
    expect((await as(A.admin, c => c.query("update webhook_deliveries set status='pending', attempts=0"))).rowCount).toBe(0);
    expect((await as(A.admin, c => c.query("delete from webhook_deliveries"))).rowCount).toBe(0);
  });
  it("(webhook, event, event_id) is unique: one delivery per subject", async () => {
    await expect(admin.query("insert into webhook_deliveries(tenant_id,webhook_id,event,event_id,payload) values ($1,$2,'conversation.completed','c1','{}')", [A.t, webhookA])).rejects.toThrow(/unique/);
  });
});

describe("product_interest", () => {
  beforeAll(async () => {
    await admin.query("insert into product_interest(tenant_id,user_id,product_slug) values ($1,$2,'whatsapp'),($3,$4,'whatsapp')", [A.t, A.admin, B.t, B.admin]);
  });
  it("members read their tenant's rows only", async () => {
    expect((await as(A.viewer, c => c.query("select user_id from product_interest"))).rows.map(r => r.user_id)).toEqual([A.admin]);
    expect((await as(B.admin, c => c.query("select tenant_id from product_interest"))).rows.map(r => r.tenant_id)).toEqual([B.t]);
  });
  it("a member can write only their own row inside their own tenant", async () => {
    await as(A.viewer, c => c.query("insert into product_interest(tenant_id,user_id,product_slug) values ($1,$2,'gbp')", [A.t, A.viewer]));
    await denied(as(A.viewer, c => c.query("insert into product_interest(tenant_id,user_id,product_slug) values ($1,$2,'gbp')", [A.t, A.admin])));   // someone else's row
    await denied(as(A.viewer, c => c.query("insert into product_interest(tenant_id,user_id,product_slug) values ($1,$2,'gbp')", [B.t, A.viewer])));   // foreign tenant
    expect((await as(A.viewer, c => c.query("update product_interest set note='hijack' where user_id=$1", [A.admin]))).rowCount).toBe(0);
    expect((await as(A.viewer, c => c.query("delete from product_interest where user_id=$1", [A.admin]))).rowCount).toBe(0);
  });
  it("outsiders see nothing; super admin sees all", async () => {
    expect((await as(uuid(), c => c.query("select * from product_interest"))).rowCount).toBe(0);
    expect((await as(SUPER, c => c.query("select * from product_interest"))).rowCount).toBe(2);
  });
});

describe("payments / invoice_counters / api_rate_limits (money + service-role tables)", () => {
  let payA: string;
  beforeAll(async () => {
    payA = (await admin.query("insert into payments(tenant_id,provider_order_id,purpose,base_paise,gst_paise,total_paise) values ($1,'order_a','topup',100000,18000,118000) returning id", [A.t])).rows[0].id;
    await admin.query("insert into payments(tenant_id,provider_order_id,purpose,base_paise,gst_paise,total_paise) values ($1,'order_b','topup',100000,18000,118000)", [B.t]);
  });
  it("members read only their own tenant's payments", async () => {
    expect((await as(A.admin, c => c.query("select provider_order_id from payments"))).rows.map(r => r.provider_order_id)).toEqual(["order_a"]);
    expect((await as(B.viewer, c => c.query("select provider_order_id from payments"))).rows.map(r => r.provider_order_id)).toEqual(["order_b"]);
    expect((await as(uuid(), c => c.query("select * from payments"))).rowCount).toBe(0);
  });
  it("tenants (even admins) cannot create, mark paid, or delete payments", async () => {
    await denied(as(A.admin, c => c.query("insert into payments(tenant_id,provider_order_id,purpose,base_paise,total_paise,status) values ($1,'forged','topup',1,1,'paid')", [A.t])));
    expect((await as(A.admin, c => c.query("update payments set status='paid', paid_at=now() where id=$1", [payA]))).rowCount).toBe(0);
    expect((await as(A.admin, c => c.query("delete from payments where id=$1", [payA]))).rowCount).toBe(0);
  });
  it("provider_order_id and provider_payment_id are unique (one settlement per provider payment)", async () => {
    await admin.query("update payments set provider_payment_id='pay_1' where id=$1", [payA]);
    await expect(admin.query("update payments set provider_payment_id='pay_1' where provider_order_id='order_b'")).rejects.toThrow(/unique/);
    await expect(admin.query("insert into payments(tenant_id,provider_order_id,purpose,base_paise,total_paise) values ($1,'order_a','topup',1,1)", [A.t])).rejects.toThrow(/unique/);
  });
  it("service-role-only tables are invisible and unwritable to tenants", async () => {
    await expect(as(A.admin, c => c.query("select * from invoice_counters"))).resolves.toHaveProperty("rowCount", 0);
    await denied(as(A.admin, c => c.query("insert into invoice_counters(fy,last_seq) values ('99-00',1)")));
    expect((await as(A.admin, c => c.query("select * from api_rate_limits"))).rowCount).toBe(0);
  });
});

describe("hardening migration 0021", () => {
  it("audit rows cannot be forged into another tenant, but can be written for one's own", async () => {
    await denied(as(A.admin, c => c.query("insert into audit_logs(tenant_id,actor_id,action) values ($1,$2,'forged')", [B.t, A.admin])));
    await denied(as(A.admin, c => c.query("insert into audit_logs(tenant_id,actor_id,action) values ($1,$2,'forged')", [A.t, B.admin])));   // actor must be the caller
    await denied(as(A.admin, c => c.query("insert into audit_logs(tenant_id,actor_id,action) values (null,$1,'forged')", [A.admin])));
    await as(A.admin, c => c.query("insert into audit_logs(tenant_id,actor_id,action) values ($1,$2,'ok')", [A.t, A.admin]));
  });
  it("a tenant admin cannot un-suspend / un-expire their tenant or re-enable exports; a platform admin can", async () => {
    await admin.query("update tenants set status='suspended', exports_enabled=false where id=$1", [A.t]);   // service role (no auth.uid())
    await denied(as(A.admin, c => c.query("update tenants set status='active' where id=$1", [A.t])));
    await denied(as(A.admin, c => c.query("update tenants set exports_enabled=true where id=$1", [A.t])));
    // ordinary profile edits still work for the admin
    expect((await as(A.admin, c => c.query("update tenants set billing_email='b@a.test', retention_days=90 where id=$1", [A.t]))).rowCount).toBe(1);
    expect((await as(SUPER, c => c.query("update tenants set status='active', exports_enabled=true where id=$1", [A.t]))).rowCount).toBe(1);
  });
});
