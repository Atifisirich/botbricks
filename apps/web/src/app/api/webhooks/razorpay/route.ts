import { handleRazorpayWebhook } from "@botbricks/billing";
import { getBillingDeps } from "@/lib/billing/deps";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Razorpay webhook. The signature is verified over the RAW body (req.text(), never re-serialised JSON). */
export async function POST(req: Request) {
  const deps = getBillingDeps();
  if (!deps) return Response.json({ error: "Payments are not configured." }, { status: 503 });
  const raw = await req.text();
  const r = await handleRazorpayWebhook(deps, raw, req.headers.get("x-razorpay-signature"));
  return Response.json(r.body, { status: r.status });
}
