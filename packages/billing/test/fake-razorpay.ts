import { createHmac } from "node:crypto";
import { RazorpayProvider } from "../src/razorpay";

export const KEY_ID = "rzp_test_FAKEKEY";
export const KEY_SECRET = "fake_key_secret";
export const WEBHOOK_SECRET = "fake_webhook_secret";

export interface FakePayment { id: string; order_id: string; amount: number; currency: string; status: "created" | "authorized" | "captured" | "failed" | "refunded" }

/** In-memory Razorpay: only the endpoints Edcruiter's working code uses. No network. */
export class FakeRazorpay {
  orders = new Map<string, { id: string; amount: number; receipt: string; notes: Record<string, string> }>();
  payments = new Map<string, FakePayment>();
  calls: { method: string; url: string; auth: string | null; body: any }[] = [];
  private n = 0;

  fetch: typeof fetch = async (input, init) => {
    const url = String(input); const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const headers = new Headers(init?.headers as HeadersInit);
    this.calls.push({ method, url, auth: headers.get("authorization"), body });
    const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
    const path = url.replace("https://api.razorpay.com/v1", "");
    if (method === "POST" && path === "/orders") {
      const id = `order_${++this.n}`; this.orders.set(id, { id, amount: body.amount, receipt: body.receipt, notes: body.notes }); return json(200, { id });
    }
    let m = path.match(/^\/payments\/([^/]+)$/);
    if (method === "GET" && m) { const p = this.payments.get(m[1]!); return p ? json(200, p) : json(404, { error: { description: "not found" } }); }
    m = path.match(/^\/payments\/([^/]+)\/capture$/);
    if (method === "POST" && m) {
      const p = this.payments.get(m[1]!); if (!p) return json(404, { error: { description: "not found" } });
      if (p.status === "authorized" && body.amount === p.amount) p.status = "captured"; return json(200, p);
    }
    return json(404, { error: { description: "unknown endpoint" } });
  };

  provider(over: Partial<ConstructorParameters<typeof RazorpayProvider>[0]> = {}) {
    return new RazorpayProvider({ keyId: KEY_ID, keySecret: KEY_SECRET, webhookSecret: WEBHOOK_SECRET, fetch: this.fetch, ...over });
  }
  /** The customer pays an order in Checkout. */
  pay(orderId: string, status: FakePayment["status"] = "captured", amount?: number): FakePayment {
    const o = this.orders.get(orderId)!; const id = `pay_${++this.n}`;
    const p: FakePayment = { id, order_id: orderId, amount: amount ?? o.amount, currency: "INR", status }; this.payments.set(id, p); return p;
  }
}

export const sign = (secret: string, message: string) => createHmac("sha256", secret).update(message).digest("hex");
export const checkoutSig = (orderId: string, paymentId: string) => sign(KEY_SECRET, `${orderId}|${paymentId}`);
export function webhookBody(event: string, p: FakePayment) {
  const raw = JSON.stringify({ event, payload: { payment: { entity: p } } });
  return { raw, sig: sign(WEBHOOK_SECRET, raw) };
}
