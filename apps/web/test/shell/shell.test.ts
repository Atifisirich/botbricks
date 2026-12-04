import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { randomUUID as uuid } from "node:crypto";
import { seedDemo, DEMO_TENANT_ID } from "../../../../scripts/seed-demo";
import { buildTenantExport, exportJson, exportZip, tenantTables } from "../../src/lib/compliance/export";
import { cancelDeletion, deletionState, requestDeletion } from "../../src/lib/compliance/deletion";
import { purgeTenantData } from "../../src/lib/compliance/purge";
import { DEFAULT_RETENTION_DAYS, enforceRetention, setRetention } from "../../src/lib/compliance/retention";
import { parseSellerInput, saveSellerSettings } from "../../src/lib/compliance/seller";
import { registerInterest, getInterest, withdrawInterest } from "../../src/lib/interest";
import { loadHome, checklist } from "../../src/lib/home";
import { makeZip, crc32 } from "../../src/lib/compliance/zip";
import { UserError, type Ctx } from "../../src/lib/campaigns/common";

const pool = new pg.Pool({ host: "localhost", user: "postgres", password: process.env.PGPASSWORD ?? "postgres", database: "botbricks_shell_unit" });
const admin: Ctx = { tenantId: DEMO_TENANT_ID, userId: uuid(), role: "tenant_admin" };
const viewer: Ctx = { ...admin, role: "viewer" };
let other: string;

beforeAll(async () => {
  await seedDemo(pool);
  other = uuid();
  await pool.query("insert into tenants(id,name) values ($1,'Other School')", [other]);
  await pool.query("insert into contact_lists(id,tenant_id,name) values ($1,$2,'x')", [uuid(), other]);
});
afterAll(async () => { await pool.end(); });

describe("demo seed", () => {
  it("is idempotent and tenant-scoped", async () => {
    const before = (await pool.query("select (select count(*) from conversations) c, (select count(*) from contacts) k, (select count(*) from wallet_transactions) w")).rows[0];
    const r = await seedDemo(pool);
    expect(r.created).toBe(false);
    expect((await pool.query("select (select count(*) from conversations) c, (select count(*) from contacts) k, (select count(*) from wallet_transactions) w")).rows[0]).toEqual(before);
    expect(r.summary).toMatchObject({ branches: 3, agents: 4, contacts: 40, campaigns: 1 });
    expect((await pool.query("select balance_paise from wallets where tenant_id=$1", [DEMO_TENANT_ID])).rows[0].balance_paise).toBe("500000");
    expect((await pool.query("select count(*) from contacts where tenant_id=$1 and phone !~ '^\\+9190000[0-9]{5}$'", [DEMO_TENANT_ID])).rows[0].count).toBe("0");
    expect((await pool.query("select count(*) from contact_lists where tenant_id=$1", [other])).rows[0].count).toBe("1");
  });
  it("home data reflects the seeded tenant", async () => {
    const h = await loadHome(pool, DEMO_TENANT_ID);
    expect(h.tenantName).toBe("Sloka Demo School");
    expect(h.activeCampaigns).toHaveLength(1);
    expect(h.recentResults.length).toBeGreaterThan(0);
    expect(Object.values(checklist(h.counts)).every(Boolean)).toBe(true);
    expect(checklist((await loadHome(pool, other)).counts).agent).toBe(false);
  });
});

describe("export", () => {
  it("covers only this tenant and drops secrets", async () => {
    await pool.query("insert into webhooks(tenant_id,url,secret) values ($1,'https://x.example','s3cret')", [DEMO_TENANT_ID]);
    const e = await buildTenantExport(pool, DEMO_TENANT_ID);
    expect(Object.keys(e.tables)).toEqual(expect.arrayContaining(["tenants", "contacts", "conversations", "audit_logs"]));
    expect(e.tables.contacts!.rows).toHaveLength(40);
    expect(JSON.stringify(e)).not.toContain("s3cret");
    expect(JSON.stringify(e)).not.toContain("Other School");
    expect(e.tables.webhooks!.rows[0]).not.toHaveProperty("secret");
    expect(JSON.parse(exportJson(e)).tables.agents).toHaveLength(4);
    expect((await tenantTables(pool))).toContain("product_interest");
  });
  it("zip has valid signatures and crc", () => {
    const z = makeZip([{ name: "a.json", data: new TextEncoder().encode("[1]") }]);
    expect(z.readUInt32LE(0)).toBe(0x04034b50);
    expect(z.readUInt32LE(14)).toBe(crc32(new TextEncoder().encode("[1]")));
    expect(z.readUInt32LE(z.length - 22)).toBe(0x06054b50);
    expect(() => makeZip([{ name: "../x", data: new Uint8Array() }])).toThrow();
    expect(exportZip({ exportedAt: new Date().toISOString(), tenantId: "t", schemaNote: "", tables: { a: { rows: [], truncated: false } } }).length).toBeGreaterThan(50);
  });
});

describe("retention", () => {
  it("only admins set a valid value and it is audited", async () => {
    await expect(setRetention(pool, viewer, 90)).rejects.toBeInstanceOf(UserError);
    await expect(setRetention(pool, admin, 7)).rejects.toBeInstanceOf(UserError);
    await setRetention(pool, admin, 90);
    expect((await pool.query("select retention_days from tenants where id=$1", [DEMO_TENANT_ID])).rows[0].retention_days).toBe(90);
    expect((await pool.query("select count(*) from audit_logs where tenant_id=$1 and action='tenant.retention_changed'", [DEMO_TENANT_ID])).rows[0].count).toBe("1");
  });
  it("enforceRetention removes old transcripts and recording paths only", async () => {
    const conv = (await pool.query("select id from conversations where tenant_id=$1 and status='completed' limit 2", [DEMO_TENANT_ID])).rows.map(r => r.id);
    await pool.query("update conversations set recording_path='rec/old.mp3', ended_at=now()-interval '200 days' where id=$1", [conv[0]]);
    await pool.query("update conversations set recording_path='rec/new.mp3', ended_at=now()-interval '1 day' where id=$1", [conv[1]]);
    const r = await enforceRetention(pool);
    expect(r.recordingPaths).toEqual(["rec/old.mp3"]);
    expect((await pool.query("select count(*) from transcripts where conversation_id=$1", [conv[0]])).rows[0].count).toBe("0");
    expect((await pool.query("select count(*) from transcripts where conversation_id=$1", [conv[1]])).rows[0].count).toBe("1");
    expect(DEFAULT_RETENTION_DAYS).toBe(365);
  });
});

describe("deletion request and purge", () => {
  it("requires admin + matching name, can be cancelled, then purge keeps invoices", async () => {
    await expect(requestDeletion(pool, viewer, { confirmName: "Sloka Demo School" })).rejects.toBeInstanceOf(UserError);
    await expect(requestDeletion(pool, admin, { confirmName: "nope" })).rejects.toBeInstanceOf(UserError);
    await requestDeletion(pool, admin, { confirmName: " sloka demo school ", reason: "closing" });
    expect((await deletionState(pool, DEMO_TENANT_ID)).state).toBe("pending");
    await expect(requestDeletion(pool, admin, { confirmName: "Sloka Demo School" })).rejects.toThrow(/already pending/);
    expect((await pool.query("select count(*) from contacts where tenant_id=$1", [DEMO_TENANT_ID])).rows[0].count).toBe("40"); // soft: nothing deleted
    await cancelDeletion(pool, admin);
    expect((await deletionState(pool, DEMO_TENANT_ID)).state).toBe("cancelled");
    await expect(purgeTenantData(pool, DEMO_TENANT_ID, uuid())).rejects.toBeInstanceOf(UserError);

    await pool.query("insert into invoices(tenant_id,fy,seq,number,taxable_paise,total_paise) values ($1,'2026-27',1,'T-1',100,118)", [DEMO_TENANT_ID]);
    await requestDeletion(pool, admin, { confirmName: "Sloka Demo School" });
    const res = await purgeTenantData(pool, DEMO_TENANT_ID, uuid());
    expect(res.deleted.contacts).toBe(40);
    for (const t of ["contacts", "conversations", "agents", "campaigns", "transcripts", "extracted_results"]) expect((await pool.query(`select count(*) from ${t} where tenant_id=$1`, [DEMO_TENANT_ID])).rows[0].count).toBe("0");
    expect((await pool.query("select count(*) from invoices where tenant_id=$1", [DEMO_TENANT_ID])).rows[0].count).toBe("1");
    expect((await pool.query("select status from tenants where id=$1", [DEMO_TENANT_ID])).rows[0].status).toBe("suspended");
    expect((await deletionState(pool, DEMO_TENANT_ID)).state).toBe("purged");
    expect((await pool.query("select count(*) from contact_lists where tenant_id=$1", [other])).rows[0].count).toBe("1");
  });
});

describe("interest + seller settings", () => {
  it("registers per user, upserts, withdraws, rejects launched/unknown products", async () => {
    const ctx: Ctx = { tenantId: other, userId: uuid(), role: "viewer" };
    await registerInterest(pool, ctx, "whatsapp", "fees");
    await registerInterest(pool, ctx, "whatsapp", "fees v2");
    const g = await getInterest(pool, ctx, "whatsapp");
    expect(g).toMatchObject({ registered: true, note: "fees v2", tenantCount: 1 });
    await expect(registerInterest(pool, ctx, "calling", "")).rejects.toBeInstanceOf(UserError);
    await expect(registerInterest(pool, ctx, "nope", "")).rejects.toBeInstanceOf(UserError);
    await withdrawInterest(pool, ctx, "whatsapp");
    expect((await getInterest(pool, ctx, "whatsapp")).registered).toBe(false);
  });
  it("validates and merges seller settings", async () => {
    const f = (o: Record<string, string>) => ({ get: (k: string) => o[k] });
    const ok = { business_name: "Acme", address: "Hyd", gstin: "36abcde1234f1z5", state_code: "36", support_email: "a@b.in" };
    expect(parseSellerInput(f(ok)).gstin).toBe("36ABCDE1234F1Z5");
    expect(() => parseSellerInput(f({ ...ok, gstin: "bad" }))).toThrow(UserError);
    expect(() => parseSellerInput(f({ ...ok, state_code: "27" }))).toThrow(/match/);
    await saveSellerSettings(pool, uuid(), parseSellerInput(f(ok)));
    const v = (await pool.query("select value from platform_settings where key='billing'")).rows[0].value;
    expect(v.business_name).toBe("Acme");
    expect(v.gst_rate_pct).toBe(18); // other keys preserved
  });
});
