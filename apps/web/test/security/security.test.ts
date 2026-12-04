import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import pg from "pg";
import { execSync } from "node:child_process";
import { randomUUID as uuid } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Security regression tests: super-admin gating on every /admin page, API-key scope, open-redirect guard, last-admin race, expired read-only. */
const DB = "botbricks_sec_app";
const pw = process.env.PGPASSWORD ?? "postgres";
const pool = new pg.Pool({ host: "localhost", user: "postgres", password: pw, database: DB, max: 8 });
const jar = new Map<string, string>(); const hdrs = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (k: string) => (jar.has(k) ? { value: jar.get(k) } : undefined), getAll: () => [], set: (k: string, v: string) => { jar.set(k, v); }, delete: (k: string) => { jar.delete(k); } }),
  headers: async () => ({ get: (k: string) => hdrs.get(k) ?? null }),
}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT:${to}`); }, notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/db", () => ({ pool, query: async (t: string, p: unknown[]) => (await pool.query(t, p)).rows }));

const Ten = await import("@/lib/auth/tenancy"); const T = await import("@/lib/auth/team"); const U = await import("@/lib/auth/user");
const Integ = await import("@/lib/integrations"); const Act = await import("@/lib/auth/action"); const Common = await import("@/lib/campaigns/common");
type AuthUser = import("@/lib/auth/identity").AuthUser;
const mk = (email: string): AuthUser => ({ id: uuid(), email, emailConfirmed: true });
const biz = (name: string) => ({ businessName: name, category: "edu_school", stateCode: "36" });
const as = (u: AuthUser | null) => U.setUserResolver(async () => u);
const root = fileURLToPath(new URL("../../../../", import.meta.url));
const adminDir = fileURLToPath(new URL("../../src/app/admin", import.meta.url));

beforeAll(async () => { execSync(`bash scripts/db-reset.sh ${DB}`, { cwd: root, env: { ...process.env, PGPASSWORD: pw }, stdio: "pipe" }); });
afterAll(async () => { U.setUserResolver(null); await pool.end(); });

const walk = (d: string): string[] => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });

describe("super-admin gating is per page/route/action, not only the layout", () => {
  const files = walk(adminDir).filter(f => /[\\/](page|route)\.tsx?$/.test(f) && !f.endsWith("layout.tsx"));
  it("every admin page and route handler checks for a platform admin itself", () => {
    expect(files.length).toBeGreaterThan(8);
    for (const f of files) expect(readFileSync(f, "utf8"), f).toMatch(/requirePlatformAdmin(Session)?\(|isPlatformAdmin/);
  });
  it("every admin server action goes through ctx()/requirePlatformAdminSession or an explicit isPlatformAdmin check", () => {
    const src = readFileSync(join(adminDir, "actions.ts"), "utf8");
    const actions = src.split("\n").filter(l => /^export async function \w+Action/.test(l));
    expect(actions.length).toBeGreaterThan(10);
    // every action body (until the next export) must call ctx() or be the stop-impersonation helper (which only clears a cookie)
    const bodies = src.split(/^export async function /m).slice(1);
    for (const b of bodies) if (!b.startsWith("stopImpersonationAction")) expect(b, b.slice(0, 40)).toMatch(/ctx\(\)/);
  });
  it("a signed-in tenant admin is redirected away from admin pages before any query runs", async () => {
    const u = mk("tenant-owner@sec.test"); await Ten.provisionTenant(pool, u, biz("Sec Co"));
    as(u);
    (globalThis as { React?: unknown }).React = { createElement: (_t: unknown, p: unknown, ...kids: unknown[]) => ({ p, kids }) };   // pages may render a denial notice instead of redirecting
    for (const f of files.filter(f => f.endsWith("page.tsx"))) {
      const mod = await import(/* @vite-ignore */ f);
      const out = await mod.default({ searchParams: Promise.resolve({}), params: Promise.resolve({ id: uuid() }) }).then((el: unknown) => JSON.stringify(el), (e: Error) => e.message);
      expect(out, f).toMatch(/^REDIRECT:\/$|Super admin only/);
    }
  });
});

describe("API keys", () => {
  it("a suspended tenant's key stops authenticating; reactivating restores it; revoked keys never work", async () => {
    const owner = mk("keys@sec.test"); const { tenantId } = await Ten.provisionTenant(pool, owner, biz("Keys Co"));
    const ctx = { tenantId, userId: owner.id, role: "tenant_admin" as const };
    const k = await Integ.createApiKey(pool, ctx, "k1");
    expect(await Integ.verifyApiKey(pool, k.key)).toMatchObject({ tenantId });
    await pool.query("update tenants set status='suspended' where id=$1", [tenantId]);
    expect(await Integ.verifyApiKey(pool, k.key)).toBeNull();
    await pool.query("update tenants set status='active' where id=$1", [tenantId]);
    expect(await Integ.verifyApiKey(pool, k.key)).not.toBeNull();
    await Integ.revokeApiKey(pool, ctx, k.id);
    expect(await Integ.verifyApiKey(pool, k.key)).toBeNull();
  });
  it("only the hash is stored", async () => {
    const owner = mk("keys2@sec.test"); const { tenantId } = await Ten.provisionTenant(pool, owner, biz("Keys Two"));
    const k = await Integ.createApiKey(pool, { tenantId, userId: owner.id, role: "tenant_admin" }, "k");
    const row = (await pool.query("select * from api_keys where id=$1", [k.id])).rows[0];
    expect(JSON.stringify(row)).not.toContain(k.key);
  });
});

describe("open redirects", () => {
  it("safeNext only returns same-site relative paths", () => {
    for (const bad of ["//evil.com", "/\\evil.com", "https://evil.com", "javascript:alert(1)", "/\t/evil.com", "/\n/evil.com", "/\u0000/x", "evil.com", ""]) expect(Act.safeNext(bad), JSON.stringify(bad)).toBe("/");
    expect(Act.safeNext("/team?x=1")).toBe("/team?x=1");
    expect(Act.safeNext(undefined, "/home")).toBe("/home");
  });
});

describe("team: last admin cannot be removed even under concurrency", () => {
  it("two admins demoting each other at the same time leaves exactly one admin", async () => {
    const a = mk("race-a@sec.test"); const { tenantId } = await Ten.provisionTenant(pool, a, biz("Race Co"));
    const b = mk("race-b@sec.test");
    await pool.query("insert into profiles(user_id,email) values ($1,$2)", [b.id, b.email]);
    await pool.query("insert into memberships(tenant_id,user_id,role) values ($1,$2,'tenant_admin')", [tenantId, b.id]);
    for (let i = 0; i < 5; i++) {
      await pool.query("update memberships set role='tenant_admin' where tenant_id=$1", [tenantId]);
      const results = await Promise.allSettled([
        T.changeMember(pool, { userId: a.id, tenantId }, b.id, { role: "viewer" }),
        T.changeMember(pool, { userId: b.id, tenantId }, a.id, { role: "viewer" }),
      ]);
      expect(results.filter(r => r.status === "fulfilled").length).toBe(1);
      expect((await pool.query("select count(*)::int n from memberships where tenant_id=$1 and role='tenant_admin'", [tenantId])).rows[0].n).toBe(1);
    }
  });
});

describe("expired subscriptions are read-only for writers", () => {
  it("assertWrite blocks viewers and read-only contexts, allows normal writers", () => {
    const base = { tenantId: uuid(), userId: uuid() };
    expect(() => Common.assertWrite({ ...base, role: "agent_manager" })).not.toThrow();
    expect(() => Common.assertWrite({ ...base, role: "viewer" })).toThrow(/read-only/);
    expect(() => Common.assertWrite({ ...base, role: "tenant_admin", readOnly: true })).toThrow(/expired/);
  });
});
