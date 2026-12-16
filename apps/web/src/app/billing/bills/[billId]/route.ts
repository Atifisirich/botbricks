import { getBill, renderBillPdf } from "@botbricks/billing";
import { pool } from "@/lib/db";
import { errorResponse, HttpError, requireBillingAdmin, UUID_RE } from "@/lib/billing/deps";

export const dynamic = "force-dynamic";

/** A business's own bill. Tenant comes from the session, so another business's bill is simply 404; drafts are too. */
export async function GET(_req: Request, ctx: { params: Promise<{ billId: string }> }) {
  try {
    const s = await requireBillingAdmin();
    const { billId } = await ctx.params;
    const bill = UUID_RE.test(billId) ? await getBill(pool as never, s.tenantId, billId, "business") : null;
    if (!bill) throw new HttpError(404, "Invoice not found.");
    return new Response(Buffer.from(await renderBillPdf(bill)), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${bill.number.replace(/\//g, "-")}.pdf"`, "Cache-Control": "private, no-store" } });
  } catch (e) { return errorResponse(e); }
}
