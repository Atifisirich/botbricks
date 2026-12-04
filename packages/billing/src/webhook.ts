import type { BillingDeps } from "./orders";
import { settlePayment } from "./settle";

export interface WebhookResult { status: number; body: { ok?: boolean; error?: string } }

/**
 * Razorpay webhook. `rawBody` MUST be the untouched request text: the signature is over those exact bytes.
 * No sign-in: the signature is the proof. Orders that are not ours are acknowledged and ignored (an account can
 * serve several sites). 5xx makes Razorpay retry, which is safe because settlement is idempotent.
 */
export async function handleRazorpayWebhook(d: BillingDeps, rawBody: string, signature: string | null | undefined): Promise<WebhookResult> {
  if (!signature || !d.provider.verifyWebhookSignature(rawBody, signature)) return { status: 401, body: { error: "Bad signature." } };
  let event: any;
  try { event = JSON.parse(rawBody); } catch { return { status: 400, body: { error: "Bad payload." } }; }
  try {
    const payment = event?.payload?.payment?.entity;
    if (["payment.captured", "order.paid"].includes(event?.event) && typeof payment?.id === "string" && typeof payment?.order_id === "string") {
      const known = await d.db.query("select 1 from payments where provider_order_id=$1", [payment.order_id]);
      if (known.rowCount) {
        const r = await settlePayment(d, payment.order_id, payment.id);
        if (!r.ok && r.pending) return { status: 503, body: { error: "Not complete yet." } };
        if (!r.ok) console.error("Razorpay webhook: payment rejected:", r.error);
      }
    }
    return { status: 200, body: { ok: true } };
  } catch (e) {
    console.error("Razorpay webhook failed:", e);
    return { status: 500, body: { error: "Try again." } };
  }
}
