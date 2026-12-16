import { getBill, renderBillPdf } from "@botbricks/billing";
import { pool } from "@/lib/db";
import { errorResponse, HttpError, requirePlatformAdmin, UUID_RE } from "@/lib/billing/deps";

export const dynamic = "force-dynamic";

/** The owner's preview of any bill, drafts included. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string; billId: string }> }) {
  try {
    await requirePlatformAdmin();
    const { id, billId } = await ctx.params;
    const bill = UUID_RE.test(id) && UUID_RE.test(billId) ? await getBill(pool as never, id, billId, "owner") : null;
    if (!bill) throw new HttpError(404, "Invoice not found.");
    return new Response(Buffer.from(await renderBillPdf(bill)), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${bill.number.replace(/\//g, "-")}.pdf"`, "Cache-Control": "private, no-store" } });
  } catch (e) { return errorResponse(e); }
}
