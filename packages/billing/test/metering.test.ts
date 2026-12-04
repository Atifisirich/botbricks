import { describe, it, expect } from "vitest";
import { DEFAULT_CHAT_RATE, chatCharge, chatRate, meterChatConversation, type Queryable } from "../src";

describe("chatCharge (pure)", () => {
  const rate = { ratePaise: 150, messageRatePaise: 80 };
  it("charges one conversation plus template messages", () => {
    expect(chatCharge({ conversations: 1, templateMessages: 0, bundledRemaining: 0, rate })).toEqual({ billedUnits: 1, bundledUsed: 0, amountPaise: 150 });
    expect(chatCharge({ conversations: 1, templateMessages: 2, bundledRemaining: 0, rate })).toEqual({ billedUnits: 1, bundledUsed: 0, amountPaise: 310 });
  });
  it("uses bundled conversations first; template messages are always charged", () => {
    expect(chatCharge({ conversations: 1, templateMessages: 1, bundledRemaining: 5, rate })).toEqual({ billedUnits: 1, bundledUsed: 1, amountPaise: 80 });
    expect(chatCharge({ conversations: 3, templateMessages: 0, bundledRemaining: 1.7, rate })).toEqual({ billedUnits: 3, bundledUsed: 1, amountPaise: 300 });
  });
  it("never negative, integer paise", () => {
    expect(chatCharge({ conversations: -1, templateMessages: -3, bundledRemaining: -2, rate })).toEqual({ billedUnits: 0, bundledUsed: 0, amountPaise: 0 });
    expect(Number.isInteger(chatCharge({ conversations: 1, templateMessages: 1, bundledRemaining: 0, rate: { ratePaise: 99.6, messageRatePaise: 0.4 } }).amountPaise)).toBe(true);
  });
});

/** Minimal in-memory double for the statements meterChatConversation / chatRate run. */
function fakeDb(o: { rateCard?: { rate_paise: number; message_rate_paise: number; tenant_id: string | null } | null; bundled?: number; balance?: number; existing?: boolean } = {}) {
  const log: { sql: string; params: unknown[] }[] = [];
  let balance = o.balance ?? 10000, bundled = o.bundled ?? 0, usageRows = o.existing ? 1 : 0;
  const db: Queryable = {
    async query(sql: string, params: unknown[] = []): Promise<{ rows: any[]; rowCount: number }> { // eslint-disable-line @typescript-eslint/no-explicit-any
      log.push({ sql, params });
      if (/from rate_cards/.test(sql)) return { rows: o.rateCard === null ? [] : [o.rateCard ?? { rate_paise: 100, message_rate_paise: 100, tenant_id: null }], rowCount: 1 };
      if (/from entitlements/.test(sql)) return { rows: [{ bundled_remaining: bundled }], rowCount: 1 };
      if (/insert into usage_records/.test(sql)) { if (usageRows) return { rows: [], rowCount: 0 }; usageRows++; return { rows: [{ id: "u1" }], rowCount: 1 }; }
      if (/update entitlements/.test(sql)) { bundled -= Number(params[2]); return { rows: [], rowCount: 1 }; }
      if (/update wallets/.test(sql)) { balance -= Number(params[1]); return { rows: [{ balance_paise: balance }], rowCount: 1 }; }
      return { rows: [], rowCount: 1 };
    },
  };
  return { db, log, state: () => ({ balance, bundled, usageRows }) };
}
const input = { tenantId: "t1", productId: "p-wa", conversationId: "c1", templateMessages: 1, rawSeconds: 600, provider: "whatsapp_mock", connected: true };

describe("meterChatConversation", () => {
  it("writes one usage row, deducts the wallet, logs the wallet transaction", async () => {
    const f = fakeDb({ rateCard: { rate_paise: 200, message_rate_paise: 50, tenant_id: "t1" } });
    const r = await meterChatConversation(f.db, input);
    expect(r).toEqual({ recorded: true, amountPaise: 250, bundledUsed: 0 });
    expect(f.state().balance).toBe(10000 - 250);
    const usage = f.log.find(l => /insert into usage_records/.test(l.sql))!;
    expect(usage.sql).toContain("'conversation'");
    expect(usage.params.slice(0, 7)).toEqual(["t1", "p-wa", "c1", 600, 1, 0, 250]);
    const wt = f.log.find(l => /wallet_transactions/.test(l.sql))!;
    expect(wt.params).toEqual(["t1", -250, "c1", 9750]);
  });
  it("is idempotent: an existing usage row means no second charge", async () => {
    const f = fakeDb({ existing: true });
    expect(await meterChatConversation(f.db, input)).toEqual({ recorded: false, amountPaise: 0, bundledUsed: 0 });
    expect(f.state().balance).toBe(10000);
    expect(f.log.some(l => /update wallets/.test(l.sql))).toBe(false);
  });
  it("uses bundled conversations and only charges the template message", async () => {
    const f = fakeDb({ bundled: 3 });
    expect(await meterChatConversation(f.db, input)).toEqual({ recorded: true, amountPaise: 100, bundledUsed: 1 });
    expect(f.state().bundled).toBe(2);
  });
  it("bills nothing when we never reached the person", async () => {
    const f = fakeDb();
    expect(await meterChatConversation(f.db, { ...input, connected: false })).toEqual({ recorded: true, amountPaise: 0, bundledUsed: 0 });
    expect(f.log.some(l => /update wallets/.test(l.sql))).toBe(false);
  });
  it("falls back to the placeholder default when no rate card exists", async () => {
    expect(await chatRate(fakeDb({ rateCard: null }).db, "t1", "p")).toEqual(DEFAULT_CHAT_RATE);
    expect((await chatRate(fakeDb({ rateCard: { rate_paise: 300, message_rate_paise: 0, tenant_id: null } }).db, "t1", "p")).source).toBe("platform");
  });
});
