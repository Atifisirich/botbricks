import { getTenantInvoice, loadSettings, renderInvoicePdf } from "@botbricks/billing";
import { pool } from "@/lib/db";
import { errorResponse, HttpError, requireBillingAdmin, UUID_RE } from "@/lib/billing/deps";

export const dynamic = "force-dynamic";

/** GST invoice PDF. Scoped to the session's tenant in SQL: another tenant's invoice id is simply 404. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const s = await requireBillingAdmin();
    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) throw new HttpError(404, "Invoice not found.");
    const found = await getTenantInvoice(pool as never, s.tenantId, id);
    if (!found) throw new HttpError(404, "Invoice not found.");
    const settings = await loadSettings(pool as never);
    const pdf = await renderInvoicePdf(found.invoice, { gstRatePct: settings.gstRatePct, paymentRef: found.paymentRef });
    return new Response(Buffer.from(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${found.invoice.number.replace(/\//g, "-")}.pdf"`, "Cache-Control": "private, no-store" } });
  } catch (e) { return errorResponse(e); }
}
