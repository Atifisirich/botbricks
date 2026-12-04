import { settlePayment } from "@botbricks/billing";
import { pool } from "@/lib/db";
import { errorResponse, getBillingDeps, requireBillingAdmin } from "@/lib/billing/deps";

export const dynamic = "force-dynamic";

/** Browser finishes a payment with the three values Checkout returns. The webhook may settle it first; both are idempotent. */
export async function POST(req: Request) {
  try {
    const s = await requireBillingAdmin();
    const deps = getBillingDeps();
    if (!deps) return Response.json({ error: "Online payment is not set up yet." }, { status: 503 });
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const orderId = String(b.razorpay_order_id ?? ""), paymentId = String(b.razorpay_payment_id ?? ""), signature = String(b.razorpay_signature ?? "");
    const own = await pool.query("select 1 from payments where provider_order_id=$1 and tenant_id=$2", [orderId, s.tenantId]);
    if (!own.rowCount) return Response.json({ error: "Payment order not found." }, { status: 404 });
    if (!deps.provider.verifyCheckoutSignature(orderId, paymentId, signature)) return Response.json({ error: "The payment could not be verified." }, { status: 400 });
    const r = await settlePayment(deps, orderId, paymentId);
    if (!r.ok) return Response.json({ error: r.error, pending: r.pending === true }, { status: r.pending ? 202 : 400 });
    return Response.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
