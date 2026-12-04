import { describe, it, expect } from "vitest";
import { randomBytes } from "node:crypto";
import { meterUnits } from "@botbricks/billing";
import { GbpAuthRevokedError, accessTokenFor, approvePost, approveReply, decryptSecret, encryptSecret, updateLocation, type GbpCtx } from "../src";

/** Minimal pg double: each handler matches SQL by regex and returns rows; every call is recorded. */
type Handler = [RegExp, (params: any[]) => { rows: any[]; rowCount?: number }];
function fakeDb(handlers: Handler[]) {
  const calls: { sql: string; params: any[] }[] = [];
  const query = async (sql: string, params: any[] = []) => {
    calls.push({ sql, params });
    for (const [re, fn] of handlers) if (re.test(sql)) { const r = fn(params); return { rows: r.rows, rowCount: r.rowCount ?? r.rows.length }; }
    throw new Error(`unexpected SQL: ${sql.slice(0, 80)}`);
  };
  return { db: { query, connect: async () => ({ query, release() {} }) } as any, calls };
}
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const NOW = new Date("2026-12-04T06:00:00Z");
const TENANT = "11111111-1111-1111-1111-111111111111";

describe("token refresh (accessTokenFor)", () => {
  const key = randomBytes(32);
  const env = { GOOGLE_GBP_CLIENT_ID: "cid", GOOGLE_GBP_CLIENT_SECRET: "sec", GBP_TOKEN_KEY: key.toString("base64"), APP_BASE_URL: "https://app.example.com" };
  const row = (expiresAt: Date) => ({ id: "conn1", status: "active", refresh_token_enc: encryptSecret("rt-1", key, TENANT), access_token_enc: encryptSecret("cached-at", key, TENANT), access_token_expires_at: expiresAt });

  it("returns the cached token while it is fresh (no network)", async () => {
    const { db } = fakeDb([[/from gbp_connections/, () => ({ rows: [row(new Date(NOW.getTime() + 30 * 60000))] })]]);
    const fetchImpl = (async () => { throw new Error("no network expected"); }) as typeof fetch;
    expect(await accessTokenFor(db, TENANT, { env, now: () => NOW, fetch: fetchImpl })).toBe("cached-at");
  });

  it("refreshes an expiring token and stores the new one encrypted", async () => {
    let stored: any[] = [];
    const { db } = fakeDb([
      [/^select id, status, refresh_token_enc/, () => ({ rows: [row(new Date(NOW.getTime() + 30_000))] })],
      [/^update gbp_connections set access_token_enc=\$2/, p => { stored = p; return { rows: [], rowCount: 1 }; }],
    ]);
    let sent = "";
    const fetchImpl = (async (_u: any, i: any) => { sent = i.body; return json({ access_token: "fresh-at", expires_in: 3600, scope: "https://www.googleapis.com/auth/business.manage" }); }) as typeof fetch;
    expect(await accessTokenFor(db, TENANT, { env, now: () => NOW, fetch: fetchImpl })).toBe("fresh-at");
    expect(new URLSearchParams(sent).get("refresh_token")).toBe("rt-1");
    expect(stored[1]).not.toContain("fresh-at");
    expect(decryptSecret(stored[1], key, TENANT)).toBe("fresh-at");
    expect((stored[2] as Date).toISOString()).toBe("2026-12-04T07:00:00.000Z");
  });

  it("force=true refreshes even a fresh token (after a 401)", async () => {
    const { db } = fakeDb([[/^select id, status/, () => ({ rows: [row(new Date(NOW.getTime() + 30 * 60000))] })], [/^update gbp_connections/, () => ({ rows: [] })]]);
    const fetchImpl = (async () => json({ access_token: "forced", expires_in: 3600 })) as typeof fetch;
    expect(await accessTokenFor(db, TENANT, { env, now: () => NOW, fetch: fetchImpl }, true)).toBe("forced");
  });

  it("a revoked grant marks the connection revoked", async () => {
    const { db, calls } = fakeDb([[/^select id, status/, () => ({ rows: [row(new Date(0))] })], [/set status='revoked'/, () => ({ rows: [], rowCount: 1 })]]);
    const fetchImpl = (async () => json({ error: "invalid_grant" }, 400)) as typeof fetch;
    await expect(accessTokenFor(db, TENANT, { env, now: () => NOW, fetch: fetchImpl })).rejects.toBeInstanceOf(GbpAuthRevokedError);
    expect(calls.some(c => /set status='revoked'/.test(c.sql))).toBe(true);
  });

  it("refuses without client credentials", async () => {
    const { db } = fakeDb([]);
    await expect(accessTokenFor(db, TENANT, { env: { GBP_TOKEN_KEY: env.GBP_TOKEN_KEY }, now: () => NOW })).rejects.toThrow(/not configured/);
  });
});

describe("role checks happen before anything is touched", () => {
  const { db, calls } = fakeDb([]);
  const viewer: GbpCtx = { tenantId: TENANT, userId: "u", role: "viewer" };
  it("viewers cannot approve replies or posts; managers cannot change listings", async () => {
    await expect(approveReply(db, viewer, "22222222-2222-2222-2222-222222222222", "ok")).rejects.toThrow(/read-only/);
    await expect(approvePost(db, viewer, "22222222-2222-2222-2222-222222222222", null)).rejects.toThrow(/read-only/);
    await expect(updateLocation(db, { ...viewer, role: "agent_manager" }, "22222222-2222-2222-2222-222222222222", { branchId: null, agentId: null, enabled: false, autoPublishPositive: false })).rejects.toThrow(/Only a tenant admin/);
    expect(calls).toHaveLength(0);
  });
});

describe("metering (billing.meterUnits)", () => {
  const base = { tenantId: TENANT, productId: "p-gbp", unit: "conversation" as const, units: 1, provider: "google", refType: "gbp_reply", refId: "rev-1", fallbackRatePaise: 200 };
  it("charges the tenant rate card when no bundle is left, and records a usage row + wallet transaction", async () => {
    const { db, calls } = fakeDb([
      [/from rate_cards/, () => ({ rows: [{ rate_paise: "250" }] })],
      [/from entitlements/, () => ({ rows: [{ bundled_remaining: "0" }] })],
      [/insert into usage_records/, () => ({ rows: [{ id: "u1" }] })],
      [/update wallets/, () => ({ rows: [{ balance_paise: "9750" }] })],
      [/insert into wallet_transactions/, () => ({ rows: [] })],
    ]);
    const r = await meterUnits(db, { ...base, conversationId: "conv-1" });
    expect(r).toEqual({ metered: true, usageRecordId: "u1", billedUnits: 1, bundledUsed: 0, amountPaise: 250, ratePaise: 250 });
    const usage = calls.find(c => /insert into usage_records/.test(c.sql))!;
    expect(usage.params).toEqual([TENANT, "p-gbp", "conv-1", "conversation", 1, 0, 250, "google"]);
    const wtx = calls.find(c => /insert into wallet_transactions/.test(c.sql))!;
    expect(wtx.params).toEqual([TENANT, -250, "gbp_reply", "rev-1", "9750"]);
  });
  it("uses the bundle first (no wallet charge)", async () => {
    const { db, calls } = fakeDb([
      [/from rate_cards/, () => ({ rows: [] })],
      [/from entitlements/, () => ({ rows: [{ bundled_remaining: "3" }] })],
      [/insert into usage_records/, () => ({ rows: [{ id: "u2" }] })],
      [/update entitlements/, () => ({ rows: [] })],
    ]);
    expect(await meterUnits(db, { ...base, conversationId: "conv-2" })).toMatchObject({ metered: true, bundledUsed: 1, amountPaise: 0, ratePaise: 200 });
    expect(calls.some(c => /wallets/.test(c.sql))).toBe(false);
  });
  it("is idempotent per conversation: a repeat inserts nothing and charges nothing", async () => {
    const { db, calls } = fakeDb([
      [/from rate_cards/, () => ({ rows: [{ rate_paise: 200 }] })],
      [/from entitlements/, () => ({ rows: [] })],
      [/insert into usage_records/, () => ({ rows: [] })],
    ]);
    expect(await meterUnits(db, { ...base, conversationId: "conv-1" })).toMatchObject({ metered: false, amountPaise: 0 });
    expect(calls.some(c => /wallets|wallet_transactions|update entitlements/.test(c.sql))).toBe(false);
  });
});
