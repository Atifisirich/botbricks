import { describe, it, expect, vi, beforeEach } from "vitest";
import { createHmac } from "node:crypto";
import { RazorpayProvider } from "@botbricks/billing";

const SECRET = "whsec_test";
const queries: string[] = [];
const stubDb = { query: async (q: string) => { queries.push(q); return { rows: [], rowCount: 0 }; }, connect: async () => { throw new Error("no tx expected"); } };
const session = { userId: "u", tenantId: "t", role: "tenant_admin", isPlatformAdmin: false };

vi.mock("@/lib/db", () => ({ pool: stubDb, query: vi.fn() }));
vi.mock("@/lib/session", () => ({ getSession: async () => session }));
vi.mock("@/lib/billing/deps", async (orig) => {
  const real = await orig<typeof import("@/lib/billing/deps")>();
  return { ...real, getBillingDeps: () => ({ db: stubDb, provider: new RazorpayProvider({ keyId: "rzp_test_x", keySecret: "k", webhookSecret: SECRET, fetch: (async () => { throw new Error("no network"); }) as typeof fetch }) }) };
});

const sig = (raw: string) => createHmac("sha256", SECRET).update(raw).digest("hex");
const post = (raw: string, signature?: string) => new Request("http://x/api/webhooks/razorpay", { method: "POST", body: raw, headers: signature ? { "x-razorpay-signature": signature } : {} });

beforeEach(() => { queries.length = 0; session.role = "tenant_admin"; session.isPlatformAdmin = false; });

describe("POST /api/webhooks/razorpay", () => {
  it("verifies the signature on the RAW body: odd whitespace and unicode survive, a re-serialised body does not", async () => {
    const { POST } = await import("@/app/api/webhooks/razorpay/route");
    const raw = '{ "event" : "payment.captured",\n  "payload":{"payment":{"entity":{"id":"pay_1","order_id":"order_zz","note":"café ₹"}}} }';
    expect((await POST(post(raw, sig(raw)))).status).toBe(200);
    expect(queries.some(q => /from payments/.test(q))).toBe(true); // got past signature + parse; unknown order is just acknowledged
    expect((await POST(post(JSON.stringify(JSON.parse(raw)), sig(raw)))).status).toBe(401);
  });
  it("rejects missing or wrong signatures before touching the database", async () => {
    const { POST } = await import("@/app/api/webhooks/razorpay/route");
    const raw = '{"event":"payment.captured"}';
    expect((await POST(post(raw))).status).toBe(401);
    expect((await POST(post(raw, "00".repeat(32)))).status).toBe(401);
    expect(queries).toHaveLength(0);
  });
});

describe("admin finance access and params", () => {
  it("CSV export is super-admin only", async () => {
    const { GET } = await import("@/app/admin/finance/export/route");
    expect((await GET(new Request("http://x/admin/finance/export"))).status).toBe(403);
  });
  it("order route refuses non-admin roles", async () => {
    const { POST } = await import("@/app/billing/api/order/route");
    session.role = "viewer";
    const res = await POST(new Request("http://x/billing/api/order", { method: "POST", body: JSON.stringify({ kind: "topup", creditPaise: 100000 }) }));
    expect(res.status).toBe(403);
  });
  it("finance params default to the current IST month and make `to` inclusive", async () => {
    const { parseFinanceParams } = await import("@/lib/billing/finance-query");
    const p = parseFinanceParams({}, new Date("2026-12-15T20:00:00Z")); // 01:30 IST on 16 Dec
    expect(p.from).toBe("2026-12-01"); expect(p.to).toBe("2026-12-16"); expect(p.group).toBe("tenant");
    const q = parseFinanceParams({ from: "2026-12-01", to: "2026-12-31", group: "month" });
    expect(q.range.from.toISOString()).toBe("2026-11-30T18:30:00.000Z"); expect(q.range.to.toISOString()).toBe("2026-12-31T18:30:00.000Z"); expect(q.group).toBe("month");
    expect(parseFinanceParams({ from: "garbage", group: "evil" }).group).toBe("tenant");
  });
});
