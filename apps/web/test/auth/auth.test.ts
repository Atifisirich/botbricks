import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import pg from "pg";
import { execSync } from "node:child_process";
import { randomUUID as uuid } from "node:crypto";
import { fileURLToPath } from "node:url";

const DB = "botbricks_auth_test";
const pw = process.env.PGPASSWORD ?? "postgres";
const pool = new pg.Pool({ host: "localhost", user: "postgres", password: pw, database: DB, max: 5 });

// getSession() reads cookies/headers and uses the shared pool: point those at test doubles.
const jar = new Map<string, string>(); const hdrs = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (k: string) => (jar.has(k) ? { value: jar.get(k) } : undefined), getAll: () => [], set: (k: string, v: string) => { jar.set(k, v); }, delete: (k: string) => { jar.delete(k); } }),
  headers: async () => ({ get: (k: string) => hdrs.get(k) ?? null }),
}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT:${to}`); } }));
vi.mock("@/lib/db", () => ({ pool, query: async (t: string, p: unknown[]) => (await pool.query(t, p)).rows }));

const A = await import("@/lib/auth/admin"); const T = await import("@/lib/auth/team"); const Ten = await import("@/lib/auth/tenancy");
const S = await import("@/lib/session"); const U = await import("@/lib/auth/user"); const I = await import("@/lib/auth/identity");
type AuthUser = import("@/lib/auth/identity").AuthUser;
const mk = (email: string, confirmed = true): AuthUser => ({ id: uuid(), email, emailConfirmed: confirmed });
const biz = (name: string, extra: Record<string, unknown> = {}) => ({ businessName: name, category: "edu_school", stateCode: "36", ...extra });
const as = (u: AuthUser | null) => U.setUserResolver(async () => u);
const redirectsTo = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { return String((e as Error).message); } return null; };

let calling: string;
beforeAll(async () => {
  execSync(`bash scripts/db-reset.sh ${DB}`, { cwd: fileURLToPath(new URL("../../../../", import.meta.url)), env: { ...process.env, PGPASSWORD: pw }, stdio: "pipe" });
  calling = (await pool.query("select id from products where slug='calling'")).rows[0].id;
});
afterAll(async () => { U.setUserResolver(null); await pool.end(); });

describe("signup / provisioning", () => {
  it("creates tenant, wallet(0), admin membership, profile and audit atomically", async () => {
    const u = mk("owner@sloka.test");
    const { tenantId } = await Ten.provisionTenant(pool, u, biz("Sloka Academics", { gstin: "36ABCDE1234F1Z5" }));
    expect((await pool.query("select balance_paise from wallets where tenant_id=$1", [tenantId])).rows[0].balance_paise).toBe("0");
    expect((await pool.query("select role from memberships where tenant_id=$1 and user_id=$2", [tenantId, u.id])).rows[0].role).toBe("tenant_admin");
    expect((await pool.query("select email from profiles where user_id=$1", [u.id])).rows[0].email).toBe("owner@sloka.test");
    expect((await pool.query("select 1 from audit_logs where tenant_id=$1 and action='tenant.signup'", [tenantId])).rowCount).toBe(1);
    expect((await pool.query("select gstin,state_code from tenants where id=$1", [tenantId])).rows[0]).toEqual({ gstin: "36ABCDE1234F1Z5", state_code: "36" });
  });
  it("rolls back everything when a step fails", async () => {
    const u = mk("x@y.test");
    await expect(Ten.provisionTenant(pool, u, biz("Bad", { category: "nope" }))).rejects.toThrow(/category/i);
    expect((await pool.query("select 1 from tenants where name='Bad'")).rowCount).toBe(0);
  });
  it("validates GSTIN against state and rejects duplicates by name", async () => {
    const u = mk("v@y.test");
    await expect(Ten.provisionTenant(pool, u, biz("Gee", { gstin: "27ABCDE1234F1Z5" }))).rejects.toThrow(/does not match/);
    await expect(Ten.provisionTenant(pool, u, biz("Gee", { gstin: "bad" }))).rejects.toThrow(/GSTIN/);
    await Ten.provisionTenant(pool, u, biz("Same"));
    await expect(Ten.provisionTenant(pool, u, biz("same"))).rejects.toThrow(/already have/);
  });
  it("an existing user (other app) can add a second business without touching their profile", async () => {
    const u = mk("teacher@other.test"); u.fullName = "Teacher T";
    await pool.query("insert into profiles(user_id,full_name,email) values ($1,'Original Name','teacher@other.test')", [u.id]);
    await Ten.provisionTenant(pool, u, biz("Biz One")); await Ten.provisionTenant(pool, u, biz("Biz Two"));
    expect((await pool.query("select count(*)::int n from memberships where user_id=$1", [u.id])).rows[0].n).toBe(2);
    expect((await pool.query("select full_name from profiles where user_id=$1", [u.id])).rows[0].full_name).toBe("Original Name");
  });
});

describe("getSession", () => {
  it("redirects anonymous users to /login and tenant-less users to /onboarding", async () => {
    as(null); expect(await redirectsTo(() => S.getSession())).toBe("REDIRECT:/login");
    as(mk("nobody@x.test")); expect(await redirectsTo(() => S.getSession())).toBe("REDIRECT:/onboarding");
  });
  it("resolves tenant/role/branches; cookie is honoured only for own memberships; viewer cannot write", async () => {
    const u = mk("multi@x.test");
    const t1 = (await Ten.provisionTenant(pool, u, biz("Multi One"))).tenantId; const t2 = (await Ten.provisionTenant(pool, u, biz("Multi Two"))).tenantId;
    const other = (await Ten.provisionTenant(pool, mk("else@x.test"), biz("Else"))).tenantId;
    as(u); jar.clear();
    expect((await I.loadSession(pool, u))!.tenantId).toBe(t1);
    jar.set(S.TENANT_COOKIE, t2); expect((await I.loadSession(pool, u, { cookieTenant: t2 }))!.tenantId).toBe(t2);
    expect((await I.loadSession(pool, u, { cookieTenant: other }))!.tenantId).toBe(t1);   // foreign tenant ignored
    jar.clear(); jar.set(S.TENANT_COOKIE, other);
    const s = await S.getSession(); expect(s.tenantId).toBe(t1); expect(s.tenants).toHaveLength(2); expect(s.isPlatformAdmin).toBe(false);
    await pool.query("update memberships set role='viewer' where tenant_id=$1 and user_id=$2", [t1, u.id]);
    expect(() => S.requireWrite({ ...s, role: "viewer" })).toThrow(/Read-only/);
    expect(() => S.requireWrite({ ...s, tenantStatus: "expired" })).toThrow(/expired/);
    expect(() => S.requireWrite(s)).not.toThrow();
    jar.clear();
  });
  it("seeds the first super admin from PLATFORM_ADMIN_EMAILS only for a confirmed email", async () => {
    const un = mk("root@x.test", false);
    expect(await I.loadSession(pool, un, { adminEmails: ["root@x.test"] })).toBeNull();
    const u = { ...un, emailConfirmed: true };
    const s = await I.loadSession(pool, u, { adminEmails: I.parseAdminEmails(" Root@X.test, other@x.test") });
    expect(s!.isPlatformAdmin).toBe(true); expect(s!.hasTenant).toBe(false); expect(s!.tenantId).toBe("00000000-0000-0000-0000-000000000000"); expect(s!.role).toBe("viewer");
    expect((await pool.query("select 1 from platform_admins where user_id=$1", [u.id])).rowCount).toBe(1);
  });
  it("suspended tenants are redirected; impersonation only works for platform admins and audits mutating requests", async () => {
    const owner = mk("susp@x.test"); const t = (await Ten.provisionTenant(pool, owner, biz("Susp Co"))).tenantId;
    const admin = mk("adm@x.test"); await pool.query("insert into platform_admins values ($1)", [admin.id]);
    await A.setTenantStatus(pool, { userId: admin.id, tenantId: null }, t, "suspended");
    as(owner); expect(await redirectsTo(() => S.getSession())).toBe("REDIRECT:/account-suspended");
    // a non-admin with the impersonation cookie gets nothing special
    jar.set(S.IMPERSONATE_COOKIE, t); expect((await I.loadSession(pool, owner, { impersonateTenant: t }))!.impersonation).toBeUndefined();
    // admin impersonates: allowed even though suspended; POST is audited with impersonating_admin_id
    as(admin); hdrs.set("x-bb-method", "POST"); hdrs.set("x-bb-path", "/agents/new");
    const s = await S.getSession(); expect(s.tenantId).toBe(t); expect(s.role).toBe("tenant_admin"); expect(s.impersonation?.adminId).toBe(admin.id);
    const row = (await pool.query("select * from audit_logs where action='impersonation.request' and tenant_id=$1", [t])).rows[0];
    expect(row.impersonating_admin_id).toBe(admin.id); expect(row.meta.path).toBe("/agents/new");
    jar.clear(); hdrs.clear();
  });
});

describe("team", () => {
  let tenant: string; const admin = mk("ta@team.test"); let branch: string;
  const actor = () => ({ userId: admin.id, tenantId: tenant });
  beforeAll(async () => {
    tenant = (await Ten.provisionTenant(pool, admin, biz("Team Co"))).tenantId;
    branch = await Ten.createBranch(pool, actor(), { name: "Main" });
  });
  it("every business has three seats, pack or not, and pending invites take one", async () => {
    await pool.query("insert into entitlements(tenant_id,product_id,max_active_agents,max_users,max_concurrent) values ($1,$2,1,20,3)", [tenant, calling]);
    await T.inviteMember(pool, actor(), { email: "A@team.test", role: "viewer", branchIds: [branch] });
    await T.inviteMember(pool, actor(), { email: "b@team.test", role: "agent_manager" });
    await expect(T.inviteMember(pool, actor(), { email: "c@team.test", role: "viewer" })).rejects.toThrow(/Your business can have 3 user/);
    // re-inviting the same email replaces, not adds a seat
    await T.inviteMember(pool, actor(), { email: "b@team.test", role: "viewer" });
    expect((await T.listInvites(pool, tenant))).toHaveLength(2);
  });
  it("rejects foreign branches and bad roles", async () => {
    const foreign = await Ten.createBranch(pool, { userId: admin.id, tenantId: (await Ten.provisionTenant(pool, mk("o@o.test"), biz("Other Co"))).tenantId }, { name: "Foreign" });
    await expect(T.inviteMember(pool, actor(), { email: "z@team.test", role: "viewer", branchIds: [foreign] })).rejects.toThrow(/Unknown branch/);
    await expect(T.inviteMember(pool, actor(), { email: "z@team.test", role: "god" })).rejects.toThrow(/role/);
  });
  it("accept requires the invited, confirmed email; token is single-use; expiry honoured", async () => {
    await pool.query("delete from invitations where tenant_id=$1", [tenant]); // free the seats
    const inv = await T.inviteMember(pool, actor(), { email: "joiner@team.test", role: "agent_manager", branchIds: [branch] });
    expect((await pool.query("select token_hash from invitations where id=$1", [inv.invitationId])).rows[0].token_hash).not.toBe(inv.token);   // stored hashed
    expect(await T.previewInvite(pool, inv.token)).toMatchObject({ tenantName: "Team Co", state: "open" });
    const wrong = { ...mk("wrong@team.test") };
    await expect(T.acceptInvite(pool, wrong, inv.token)).rejects.toThrow(/sent to joiner@team.test/);
    await expect(T.acceptInvite(pool, { ...mk("joiner@team.test", false) }, inv.token)).rejects.toThrow(/confirm/);
    const j = mk("joiner@team.test");
    await expect(T.acceptInvite(pool, j, inv.token, new Date(Date.now() + 8 * 86_400_000))).rejects.toThrow(/expired/);
    await T.acceptInvite(pool, j, inv.token);
    const m = (await pool.query("select role,branch_ids from memberships where tenant_id=$1 and user_id=$2", [tenant, j.id])).rows[0];
    expect(m).toEqual({ role: "agent_manager", branch_ids: [branch] });
    await expect(T.acceptInvite(pool, j, inv.token)).rejects.toThrow(/no longer valid/);
    await expect(T.inviteMember(pool, actor(), { email: "joiner@team.test", role: "viewer" })).rejects.toThrow(/already on your team/);
  });
  it("cannot demote or remove the last admin; role change and removal work", async () => {
    await expect(T.changeMember(pool, actor(), admin.id, { role: "viewer" })).rejects.toThrow(/at least one admin/);
    await expect(T.removeMember(pool, actor(), admin.id)).rejects.toThrow(/last admin/);
    const j = (await pool.query("select user_id from memberships where tenant_id=$1 and role='agent_manager'", [tenant])).rows[0].user_id;
    await T.changeMember(pool, actor(), j, { role: "tenant_admin" });
    await T.changeMember(pool, actor(), admin.id, { role: "viewer" });
    await T.removeMember(pool, { userId: j, tenantId: tenant }, admin.id);
    expect((await pool.query("select 1 from memberships where tenant_id=$1 and user_id=$2", [tenant, admin.id])).rowCount).toBe(0);
    await expect(T.removeMember(pool, actor(), uuid())).rejects.toThrow(/Unknown member/);
  });
});

describe("branches and business profile", () => {
  it("CRUD is tenant-scoped; used branches cannot be deleted; deletion cleans memberships", async () => {
    const u = mk("br@x.test"); const t = (await Ten.provisionTenant(pool, u, biz("Branchy"))).tenantId; const a = { userId: u.id, tenantId: t };
    const b1 = await Ten.createBranch(pool, a, { name: "Campus 1", city: "Hyderabad" }); const b2 = await Ten.createBranch(pool, a, { name: "Campus 2" });
    await Ten.createBranch(pool, a, { name: "Campus 3" });
    await expect(Ten.createBranch(pool, a, { name: "campus 1" })).rejects.toThrow(/already exists/);
    await Ten.updateBranch(pool, a, b1, { name: "Campus One", city: "HYD" });
    const otherT = (await Ten.provisionTenant(pool, mk("o2@x.test"), biz("Outsider"))).tenantId;
    await expect(Ten.updateBranch(pool, { userId: u.id, tenantId: otherT }, b1, { name: "Hack" })).rejects.toThrow(/Unknown branch/);
    await expect(Ten.deleteBranch(pool, { userId: u.id, tenantId: otherT }, b1)).rejects.toThrow(/Unknown branch/);
    await pool.query("update memberships set branch_ids=array[$2::uuid] where tenant_id=$1", [t, b2]);
    await pool.query("insert into contact_lists(tenant_id,branch_id,name) values ($1,$2,'L')", [t, b2]);
    await expect(Ten.deleteBranch(pool, a, b2)).rejects.toThrow(/still used/);
    await pool.query("delete from contact_lists where tenant_id=$1", [t]);
    await Ten.deleteBranch(pool, a, b2);
    expect((await pool.query("select branch_ids from memberships where tenant_id=$1", [t])).rows[0].branch_ids).toEqual([]);
    expect(await Ten.listBranches(pool, t)).toHaveLength(2);
  });
  it("business profile updates validate GSTIN/state/email", async () => {
    const u = mk("bp@x.test"); const t = (await Ten.provisionTenant(pool, u, biz("Profile Co"))).tenantId; const a = { userId: u.id, tenantId: t };
    await Ten.updateBusinessProfile(pool, a, { name: "Profile Co Pvt", stateCode: "29", gstin: "29ABCDE1234F1Z5", address: "MG Road", billingEmail: "Bills@X.test" });
    expect(await Ten.getBusinessProfile(pool, t)).toMatchObject({ name: "Profile Co Pvt", stateCode: "29", gstin: "29ABCDE1234F1Z5", address: "MG Road", billingEmail: "bills@x.test" });
    await expect(Ten.updateBusinessProfile(pool, a, { name: "P", stateCode: "29" })).rejects.toThrow(/required/);
    await expect(Ten.updateBusinessProfile(pool, a, { name: "Pp", stateCode: "29", billingEmail: "nope" })).rejects.toThrow(/email/);
  });
});

describe("super admin", () => {
  const adminId = uuid(); const actor = { userId: adminId, tenantId: null };
  let t: string;
  beforeAll(async () => { t = (await Ten.provisionTenant(pool, mk("w@x.test"), biz("Wallet Co"))).tenantId; });
  it("wallet adjustment: kind adjustment, balance + ledger + audit atomically; needs reason", async () => {
    expect(A.rupeesToPaise("1500.5")).toBe(150050); expect(A.rupeesToPaise("-2")).toBe(-200); expect(() => A.rupeesToPaise("1.234")).toThrow();
    const r = await A.adjustWallet(pool, actor, t, 150050, "Goodwill credit"); expect(r.balancePaise).toBe(150050);
    await A.adjustWallet(pool, actor, t, -50, "Correction");
    const w = (await pool.query("select balance_paise from wallets where tenant_id=$1", [t])).rows[0]; expect(w.balance_paise).toBe("150000");
    const tx = (await pool.query("select kind,amount_paise,balance_after_paise from wallet_transactions where tenant_id=$1 order by created_at", [t])).rows;
    expect(tx.map(x => x.kind)).toEqual(["adjustment", "adjustment"]); expect(tx[1].balance_after_paise).toBe("150000");
    expect((await pool.query("select meta from audit_logs where action='admin.wallet_adjust' and tenant_id=$1 and actor_id=$2", [t, adminId])).rowCount).toBe(2);
    await expect(A.adjustWallet(pool, actor, t, 100, "")).rejects.toThrow(/reason/i);
    await expect(A.adjustWallet(pool, actor, t, 0, "x y")).rejects.toThrow(/non-zero/);
    await expect(A.adjustWallet(pool, actor, uuid(), 100, "no wallet")).rejects.toThrow(/no wallet/);
  });
  it("grant pack without payment: one-year term + entitlement, audited, refused while a term runs", async () => {
    const pack = (await pool.query("select k.id from packs k join products p on p.id=k.product_id where p.slug='calling' and k.slug='single'")).rows[0].id;
    expect((await A.grantablePacks(pool)).some(p => p.id === pack)).toBe(true);
    await expect(A.grantPack(pool, actor, t, pack, "")).rejects.toThrow(/reason/i);
    const r = await A.grantPack(pool, actor, t, pack, "Owner testing");
    expect(r.endsAt.getTime()).toBeGreaterThan(Date.now() + 360 * 86400000);
    const e = (await pool.query("select e.max_active_agents from entitlements e join products p on p.id=e.product_id where e.tenant_id=$1 and p.slug='calling'", [t])).rows[0];
    expect(e.max_active_agents).toBe(1);
    expect((await pool.query("select 1 from audit_logs where action='admin.pack_grant' and tenant_id=$1", [t])).rowCount).toBe(1);
    await expect(A.grantPack(pool, actor, t, pack, "again")).rejects.toThrow(/already has a running term/);
  });
  it("phone numbers: allowance from the plan, over-allowance needs a reason, unique, removable, audited", async () => {
    const add = (e164: string, numberType = "landline", extra: Record<string, unknown> = {}) =>
      A.addTenantNumber(pool, actor, t, { e164, numberType, provider: "plivo", direction: "both", ...extra });
    await expect(add("12345")).rejects.toThrow(/\+91/);
    await add("040 1234 5678");                                    // the Single pack's included landline
    await expect(add("+914012345679")).rejects.toThrow(/allows 1 landline/);
    await expect(add("+914012345679", "landline", { overAllowance: true })).rejects.toThrow(/reason/i);
    await add("+914012345679", "landline", { overAllowance: true, reason: "Pilot" });
    await expect(add("+919876543210", "mobile")).rejects.toThrow(/allows 0 mobile/);
    await expect(add("+914012345678", "landline", { overAllowance: true, reason: "x" })).rejects.toThrow(/already in use/);
    const d = (await A.getTenantDetail(pool, t))!;
    expect(d.numbers.map((n: { e164: string }) => n.e164)).toEqual(["+914012345678", "+914012345679"]);
    await A.removeTenantNumber(pool, actor, t, d.numbers[1].id);
    expect((await pool.query("select action from audit_logs where tenant_id=$1 and action like 'admin.phone_number%' order by created_at", [t])).rows.map(r => r.action))
      .toEqual(["admin.phone_number_add", "admin.phone_number_add", "admin.phone_number_remove"]);
  });
  it("tenant status, listing and detail", async () => {
    await A.setTenantStatus(pool, actor, t, "expired");
    expect((await A.listTenants(pool, { search: "wallet co", status: "expired" })).map(x => x.id)).toEqual([t]);
    expect((await A.getTenantDetail(pool, t))!.wallet.balance_paise).toBe("150000");
    await expect(A.setTenantStatus(pool, actor, t, "banana")).rejects.toThrow(/Invalid/);
  });
  it("packs, add-ons, rate cards, providers, categories, templates, DNC, seller details", async () => {
    await A.createPack(pool, actor, calling, "gold", { name: "Gold", pricePaise: 9000000, maxActiveAgents: 8, maxUsers: 30, maxConcurrent: 15, bundledUnits: 0, active: true });
    const packId = (await pool.query("select id from packs where slug='gold'")).rows[0].id;
    await A.updatePack(pool, actor, packId, { name: "Gold+", pricePaise: 9500000, maxActiveAgents: 9, maxUsers: 30, maxConcurrent: 15, bundledUnits: 0, active: false });
    expect((await pool.query("select name,price_paise,active from packs where id=$1", [packId])).rows[0]).toEqual({ name: "Gold+", price_paise: "9500000", active: false });
    await expect(A.updatePack(pool, actor, packId, { name: "Gx", pricePaise: -1, maxActiveAgents: 1, maxUsers: 1, maxConcurrent: 1, bundledUnits: 0, active: true })).rejects.toThrow(/Price/);
    const rc = await A.saveRateCard(pool, actor, { productId: calling, packId, ratePaise: 700, floorPaise: 500, pulseSeconds: 60, chargeUnanswered: false });
    await expect(A.saveRateCard(pool, actor, { id: rc, productId: calling, ratePaise: 100, floorPaise: 500, pulseSeconds: 60, chargeUnanswered: false })).rejects.toThrow(/floor/);
    await A.deleteRateCard(pool, actor, rc);
    const ad = await A.createAddon(pool, actor, calling, { name: "Extra", extraAgents: 2, pricePaise: 100 }); await A.updateAddon(pool, actor, ad, { name: "Extra2", extraAgents: 2, pricePaise: 200 });
    const prov = (await pool.query("select id from provider_configs where provider='sarvam'")).rows[0].id;
    await A.updateProvider(pool, actor, prov, { costPerUnitPaise: 400, globalConcurrency: 30, enabled: true });
    expect((await pool.query("select cost_per_unit_paise,global_concurrency from provider_configs where id=$1", [prov])).rows[0]).toEqual({ cost_per_unit_paise: "400", global_concurrency: 30 });
    const cat = await A.saveCategory(pool, actor, { slug: "gym", name: "Gyms", sortOrder: 9, hidden: false });
    await A.saveCategory(pool, actor, { id: cat, name: "Gyms", sortOrder: 9, hidden: true });
    await expect(Ten.provisionTenant(pool, mk("g@x.test"), { businessName: "Gym", category: "gym", stateCode: "36" })).rejects.toThrow(/category/);   // hidden
    const tp = await A.saveTemplate(pool, actor, { categoryId: cat, productId: calling, name: "Trial", specJson: '{"a":1}', sortOrder: 0, hidden: false });
    await A.saveTemplate(pool, actor, { id: tp, name: "Trial", sortOrder: 0, hidden: true });
    expect((await pool.query("select hidden,spec from templates where id=$1", [tp])).rows[0]).toEqual({ hidden: true, spec: { a: 1 } });
    await expect(A.saveTemplate(pool, actor, { id: tp, name: "Tt", specJson: "[1]", sortOrder: 0, hidden: false })).rejects.toThrow(/object/);
    await A.addGlobalDnc(pool, actor, "98765 43210", "legal"); await expect(A.addGlobalDnc(pool, actor, "+919876543210")).rejects.toThrow(/already/);
    const dnc = (await pool.query("select id from dnc_entries where tenant_id is null and phone='+919876543210'")).rows[0].id; await A.removeGlobalDnc(pool, actor, dnc);
    await A.updateSellerDetails(pool, actor, { businessName: "BotBricks Pvt Ltd", address: "Hyderabad", gstin: "36ABCDE1234F1Z5", stateCode: "36" });
    const v = (await pool.query("select value from platform_settings where key='billing'")).rows[0].value;
    expect(v).toMatchObject({ business_name: "BotBricks Pvt Ltd", gstin: "36ABCDE1234F1Z5", state_name: "Telangana", sac_code: "998314" });   // other keys preserved
    const log = await A.queryAudit(pool, { action: "admin." }); expect(log.length).toBeGreaterThan(8);
  });
  it("audit log is append-only", async () => {
    await expect(pool.query("delete from audit_logs")).rejects.toThrow(/append-only/);
  });
});

describe("calls at the same time, set by the super admin", () => {
  it("saves a number per business, rejects nonsense and goes back to the pack when emptied", async () => {
    const t = (await Ten.provisionTenant(pool, mk("cc@x.test"), biz("Lines Co"))).tenantId;
    const actor = { userId: uuid() };
    expect(await A.concurrencySetting(pool, t)).toBeNull();
    await A.setTenantConcurrency(pool, actor, t, "7");
    expect(await A.concurrencySetting(pool, t)).toBe(7);
    await expect(A.setTenantConcurrency(pool, actor, t, "0")).rejects.toThrow(/Calls at once/);
    await expect(A.setTenantConcurrency(pool, actor, uuid(), "2")).rejects.toThrow(/Unknown tenant/);
    await A.setTenantConcurrency(pool, actor, t, "");
    expect(await A.concurrencySetting(pool, t)).toBeNull();
  });
});
