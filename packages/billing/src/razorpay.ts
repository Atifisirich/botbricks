import { createHmac, timingSafeEqual } from "node:crypto";
import type { PaymentProvider, ProviderPayment } from "./provider";

const API = "https://api.razorpay.com/v1";

export interface RazorpayConfig {
  keyId: string; keySecret: string; webhookSecret?: string | null;
  /** Injectable for tests: no real network is ever needed. */
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** Constant-time HMAC-SHA256 hex check. Different lengths simply fail. */
export function hmacMatches(secret: string, message: string, signature: string): boolean {
  if (!secret || !signature) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(message).digest("hex"));
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(expected, given);
}

interface RzpPayment { id: string; order_id: string | null; amount: number; currency: string; status: ProviderPayment["status"] }
const toPayment = (p: RzpPayment): ProviderPayment => ({ id: p.id, orderId: p.order_id, amountPaise: p.amount, currency: p.currency, status: p.status });

export class RazorpayProvider implements PaymentProvider {
  readonly name = "razorpay";
  readonly isTest: boolean;
  readonly publicKey: string;
  private readonly f: typeof fetch;
  constructor(private readonly cfg: RazorpayConfig) {
    this.isTest = cfg.keyId.startsWith("rzp_test_");
    this.publicKey = cfg.keyId;
    this.f = cfg.fetch ?? fetch;
  }

  private async call<T>(path: string, body?: unknown): Promise<T> {
    const res = await this.f(`${API}${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Basic ${Buffer.from(`${this.cfg.keyId}:${this.cfg.keySecret}`).toString("base64")}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 15_000),
    });
    const data = (await res.json().catch(() => null)) as any;
    if (!res.ok || !data) throw new Error(`Razorpay ${res.status}: ${data?.error?.description ?? "no reply"}`);
    return data as T;
  }

  createOrder(i: { amountPaise: number; receipt: string; notes: Record<string, string> }) {
    return this.call<{ id: string }>("/orders", { amount: i.amountPaise, currency: "INR", receipt: i.receipt, notes: i.notes });
  }
  async fetchPayment(paymentId: string) { return toPayment(await this.call<RzpPayment>(`/payments/${encodeURIComponent(paymentId)}`)); }
  async capture(paymentId: string, amountPaise: number) {
    return toPayment(await this.call<RzpPayment>(`/payments/${encodeURIComponent(paymentId)}/capture`, { amount: amountPaise, currency: "INR" }));
  }
  verifyCheckoutSignature(orderId: string, paymentId: string, signature: string) {
    return hmacMatches(this.cfg.keySecret, `${orderId}|${paymentId}`, signature);
  }
  verifyWebhookSignature(rawBody: string, signature: string) {
    return !!this.cfg.webhookSecret && hmacMatches(this.cfg.webhookSecret, rawBody, signature);
  }
}

/**
 * Provider from environment, or null when keys are missing. Refuses test keys in production
 * (unless RAZORPAY_ALLOW_TEST=1) so pretend money can never buy real minutes.
 */
export function razorpayFromEnv(env: Record<string, string | undefined>, fetchImpl?: typeof fetch): RazorpayProvider | null {
  const keyId = env.RAZORPAY_KEY_ID?.trim(); const keySecret = env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) return null;
  if (keyId.startsWith("rzp_test_") && env.NODE_ENV === "production" && env.RAZORPAY_ALLOW_TEST !== "1") return null;
  return new RazorpayProvider({ keyId, keySecret, webhookSecret: env.RAZORPAY_WEBHOOK_SECRET?.trim() || null, fetch: fetchImpl });
}
