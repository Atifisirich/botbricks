import { describe, it, expect, beforeAll, afterAll } from "vitest";
import pg from "pg";
import { execSync } from "node:child_process";
import { randomUUID as uuid } from "node:crypto";

const DB = "botbricks_rls_test";
const base = { host: "localhost", user: "postgres", password: process.env.PGPASSWORD ?? "postgres" };
let admin: pg.Client;
const A = { t: uuid(), admin: uuid(), mgr: uuid(), viewer: uuid() };
const B = { t: uuid(), admin: uuid() };
const SUPER = uuid(); const OUTSIDER = uuid();
let productId: string, agentA: string, agentB: string;

/** Run fn as an authenticated app user (RLS enforced). */
async function as<T>(user: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ ...base, database: DB }); await c.connect();
  try {
    await c.query("begin");
    await c.query("set local role authenticated");
    await c.query("select set_config('request.jwt.claim.sub', $1, true)", [user]);
    const r = await fn(c); await c.query("rollback"); return r;
  } finally { await c.end(); }
}
const denied = async (p: Promise<unknown>) => { await expect(p).rejects.toThrow(/row-level security|permission denied|append-only/); };

beforeAll(async () => {
  execSync(`bash scripts/db-reset.sh ${DB}`, { cwd: "../..", env: { ...process.env, PGPASSWORD: base.password }, stdio: "pipe" });
  admin = new pg.Client({ ...base, database: DB }); await admin.connect();
  await admin.query("grant usage on schema public, auth to authenticated; grant all on all tables in schema public to authenticated; grant execute on all functions in schema public to authenticated");
  await admin.query("insert into platform_admins values ($1)", [SUPER]);
  productId = (await admin.query("select id from products where slug='calling'")).rows[0].id;
  for (const t of [A, B]) await admin.query("insert into tenants(id,name) values ($1,$2)", [t.t, "tenant " + t.t.slice(0, 4)]);
  const m = (t: string, u: string, r: string) => admin.query("insert into memberships(tenant_id,user_id,role) values ($1,$2,$3)", [t, u, r]);
  await m(A.t, A.admin, "tenant_admin"); await m(A.t, A.mgr, "agent_manager"); await m(A.t, A.viewer, "viewer"); await m(B.t, B.admin, "tenant_admin");
  agentA = (await admin.query("insert into agents(tenant_id,product_id,name) values ($1,$2,'A-agent') returning id", [A.t, productId])).rows[0].id;
  agentB = (await admin.query("insert into agents(tenant_id,product_id,name) values ($1,$2,'B-agent') returning id", [B.t, productId])).rows[0].id;
  await admin.query("insert into wallets(tenant_id,balance_paise) values ($1,100000),($2,100000)", [A.t, B.t]);
  await admin.query("insert into api_keys(tenant_id,name,key_hash,prefix) values ($1,'k','h1','bb_')", [A.t]);
  await admin.query("insert into dnc_entries(tenant_id,phone) values (null,'+919999999999')");
});
afterAll(async () => { await admin?.end(); });

describe("tenant isolation (RLS)", () => {
  it("tenant A admin sees only own agents", async () => {
    const r = await as(A.admin, c => c.query("select name from agents"));
    expect(r.rows.map(x => x.name)).toEqual(["A-agent"]);
  });
  it("cannot read another tenant's row by id", async () => {
    const r = await as(A.admin, c => c.query("select * from agents where id=$1", [agentB]));
    expect(r.rowCount).toBe(0);
  });
  it("cannot insert into another tenant", async () => {
    await denied(as(A.admin, c => c.query("insert into agents(tenant_id,product_id,name) values ($1,$2,'x')", [B.t, productId])));
  });
  it("cannot update/delete another tenant's rows (silently 0 rows)", async () => {
    expect((await as(A.admin, c => c.query("update agents set name='pwn' where id=$1", [agentB]))).rowCount).toBe(0);
    expect((await as(A.admin, c => c.query("delete from agents where id=$1", [agentB]))).rowCount).toBe(0);
  });
  it("cannot move own row to another tenant", async () => {
    await denied(as(A.admin, c => c.query("update agents set tenant_id=$1 where id=$2", [B.t, agentA])));
  });
  it("user with no membership sees nothing", async () => {
    expect((await as(OUTSIDER, c => c.query("select * from agents"))).rowCount).toBe(0);
    expect((await as(OUTSIDER, c => c.query("select * from tenants"))).rowCount).toBe(0);
  });
  it("only sees own tenant row & wallet", async () => {
    expect((await as(A.admin, c => c.query("select id from tenants"))).rows.map(r => r.id)).toEqual([A.t]);
    expect((await as(A.admin, c => c.query("select tenant_id from wallets"))).rows.map(r => r.tenant_id)).toEqual([A.t]);
  });
});
describe("roles", () => {
  it("viewer is read-only", async () => {
    expect((await as(A.viewer, c => c.query("select * from agents"))).rowCount).toBe(1);
    await denied(as(A.viewer, c => c.query("insert into agents(tenant_id,product_id,name) values ($1,$2,'v')", [A.t, productId])));
  });
  it("agent manager can write agents", async () => {
    const r = await as(A.mgr, c => c.query("insert into agents(tenant_id,product_id,name) values ($1,$2,'m') returning id", [A.t, productId]));
    expect(r.rowCount).toBe(1);
  });
  it("only tenant_admin reads api_keys", async () => {
    expect((await as(A.admin, c => c.query("select * from api_keys"))).rowCount).toBe(1);
    expect((await as(A.mgr, c => c.query("select * from api_keys"))).rowCount).toBe(0);
    expect((await as(B.admin, c => c.query("select * from api_keys"))).rowCount).toBe(0);
  });
  it("tenant admin cannot write wallet or invoices (money is server-only)", async () => {
    expect((await as(A.admin, c => c.query("update wallets set balance_paise=999999999 where tenant_id=$1", [A.t]))).rowCount).toBe(0);
    await denied(as(A.admin, c => c.query("insert into wallet_transactions(tenant_id,amount_paise,kind) values ($1,100,'topup')", [A.t])));
  });
  it("only tenant admin manages memberships", async () => {
    await denied(as(A.mgr, c => c.query("insert into memberships(tenant_id,user_id,role) values ($1,$2,'viewer')", [A.t, uuid()])));
  });
  it("tenant cannot write platform catalogue or become platform admin", async () => {
    await denied(as(A.admin, c => c.query("insert into products(slug,name) values ('x','x')")));
    await denied(as(A.admin, c => c.query("insert into platform_admins values ($1)", [A.admin])));
  });
});
describe("platform admin & DNC & audit", () => {
  it("super admin sees all tenants", async () => {
    expect((await as(SUPER, c => c.query("select id from tenants"))).rowCount).toBe(2);
  });
  it("global DNC (tenant_id null) not writable by tenants and not readable by them", async () => {
    expect((await as(A.admin, c => c.query("select * from dnc_entries"))).rowCount).toBe(0);
    await denied(as(A.admin, c => c.query("insert into dnc_entries(tenant_id,phone) values (null,'+918888888888')")));
  });
  it("audit log is append-only and tenant-scoped", async () => {
    await admin.query("insert into audit_logs(tenant_id,actor_id,action) values ($1,$2,'login')", [B.t, B.admin]);
    expect((await as(A.admin, c => c.query("select * from audit_logs"))).rowCount).toBe(0);
    await expect(admin.query("delete from audit_logs")).rejects.toThrow(/append-only/);
  });
  it("contacts phone must be E.164 India", async () => {
    const l = (await admin.query("insert into contact_lists(tenant_id,name) values ($1,'l') returning id", [A.t])).rows[0].id;
    await expect(admin.query("insert into contacts(tenant_id,list_id,name,phone) values ($1,$2,'n','12345')", [A.t, l])).rejects.toThrow();
  });
  it("usage / wallet-credit idempotency constraint exists", async () => {
    await admin.query("insert into wallet_transactions(tenant_id,amount_paise,kind,ref_type,ref_id) values ($1,100,'topup','razorpay','pay_1')", [A.t]);
    await expect(admin.query("insert into wallet_transactions(tenant_id,amount_paise,kind,ref_type,ref_id) values ($1,100,'topup','razorpay','pay_1')", [A.t])).rejects.toThrow(/unique/);
  });
});
