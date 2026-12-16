import { startBillPayment, startPackPurchase, startTopup } from "@botbricks/billing";
import { errorResponse, getBillingDeps, requireBillingAdmin, UUID_RE } from "@/lib/billing/deps";

export const dynamic = "force-dynamic";

/** Start a payment. POST { kind: 'topup', creditPaise } | { kind: 'pack', packId, extraAgents?, extraLandlines?, mobileNumbers? }. The server prices everything. */
export async function POST(req: Request) {
  try {
    const s = await requireBillingAdmin();
    const deps = getBillingDeps();
    if (!deps) return Response.json({ error: "Online payment is not set up yet." }, { status: 503 });
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    let r;
    if (body.kind === "topup") r = await startTopup(deps, { tenantId: s.tenantId, creditPaise: body.creditPaise, requestedBy: s.userId });
    else if (body.kind === "pack" && typeof body.packId === "string" && UUID_RE.test(body.packId)) {
      r = await startPackPurchase(deps, { tenantId: s.tenantId, packId: body.packId, extraAgents: Number(body.extraAgents ?? 0),
        extraLandlines: Number(body.extraLandlines ?? 0), mobileNumbers: Number(body.mobileNumbers ?? 0), requestedBy: s.userId });
    } else if (body.kind === "bill" && typeof body.billId === "string" && UUID_RE.test(body.billId)) r = await startBillPayment(deps, { tenantId: s.tenantId, billId: body.billId, requestedBy: s.userId });
    else return Response.json({ error: "Bad request." }, { status: 400 });
    if (!r.ok) return Response.json({ error: r.error }, { status: 400 });
    if ("scheduled" in r) return Response.json({ scheduled: true, message: r.message });
    return Response.json({ key_id: r.keyId, order_id: r.orderId, amount: r.amountPaise, description: r.description, test: r.isTest });
  } catch (e) { return errorResponse(e); }
}
