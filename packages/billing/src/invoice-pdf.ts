import { PDFDocument, rgb } from "pdf-lib";
import { drawText, loadPdfFonts, wrap as wrapText } from "@botbricks/pdf-text";
import { drawBotBricksBrand } from "./brand-pdf";
import type { InvoiceRow } from "./invoices";
import { formatInr } from "./pure";

const INK = rgb(0.06, 0.09, 0.16), MUTED = rgb(0.39, 0.45, 0.55), RULE = rgb(0.89, 0.91, 0.94), BRAND = rgb(0.31, 0.27, 0.9);
const LEFT = 48, RIGHT = 547;

/** Collapse whitespace. Fonts come from @botbricks/pdf-text (Latin, ₹, Hindi, Telugu); characters no font covers print as "?". */
export const pdfSafe = (s: string) => s.replace(/\s+/g, " ").trim();
const rs = (paise: number) => formatInr(paise);
const dayIst = (d: Date) => new Date(d).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "long", year: "numeric" });
const n = (v: string | number) => Number(v);

/** One-page GST tax invoice, rendered purely from the stored invoice row, so re-downloads are identical. */
export async function renderInvoicePdf(inv: InvoiceRow, opts: { gstRatePct?: number; paymentRef?: string | null } = {}): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(inv.number); pdf.setCreationDate(new Date(inv.issued_at)); pdf.setModificationDate(new Date(inv.issued_at));
  const seller = inv.seller; const buyer = inv.buyer;
  // Fonts for every script the invoice will contain (buyer names/addresses may be in Hindi or Telugu).
  const fonts = await loadPdfFonts(pdf, JSON.stringify([seller, buyer, inv.lines.map(l => l.description), opts.paymentRef ?? ""]));
  const page = pdf.addPage([595.28, 841.89]);
  let y = 785;
  const draw = (s: string, x: number, o: { bold?: boolean; size?: number; color?: ReturnType<typeof rgb>; right?: boolean } = {}) => {
    drawText(page, pdfSafe(s), { x, y, size: o.size ?? 10, fonts, bold: o.bold, color: o.color ?? INK, right: o.right });
  };
  const wrap = (s: string, width: number) => wrapText(pdfSafe(s), width, 10, fonts);
  const rule = () => page.drawLine({ start: { x: LEFT, y }, end: { x: RIGHT, y }, thickness: 1, color: RULE });

  const ratePct = opts.gstRatePct ?? 18;
  const intra = n(inv.igst_paise) === 0 && n(inv.cgst_paise) + n(inv.sgst_paise) > 0;

  drawBotBricksBrand(page, LEFT, 808, 36);
  draw("TAX INVOICE", RIGHT, { bold: true, size: 15, color: BRAND, right: true });
  y -= 17; draw(inv.number, RIGHT, { bold: true, size: 11, right: true });
  y -= 14; draw(`Date: ${dayIst(inv.issued_at)}`, RIGHT, { right: true, color: MUTED });
  y = 756;

  draw(`A unit of ${seller.name}`, LEFT, { bold: true, size: 10 }); y -= 14;
  for (const l of wrap(seller.address ?? "", 300)) { draw(l, LEFT, { color: MUTED }); y -= 13; }
  if (seller.gstin) { draw(`GSTIN: ${seller.gstin}`, LEFT, { color: MUTED }); y -= 13; }
  if (seller.stateCode) { draw(`State: ${seller.stateName ?? ""} (${seller.stateCode})`, LEFT, { color: MUTED }); y -= 13; }
  y -= 12; rule(); y -= 20;

  draw("Billed to", LEFT, { color: MUTED }); y -= 15;
  draw(buyer.name, LEFT, { bold: true, size: 11 }); y -= 14;
  for (const l of wrap(buyer.address ?? "", 300)) { draw(l, LEFT, { color: MUTED }); y -= 13; }
  if (buyer.gstin) { draw(`GSTIN: ${buyer.gstin}`, LEFT, { color: MUTED }); y -= 13; }
  if (buyer.stateCode) { draw(`Place of supply: ${buyer.stateName ?? "State"} (${buyer.stateCode})`, LEFT, { color: MUTED }); y -= 13; }
  y -= 14; rule(); y -= 16;

  draw("Description", LEFT, { bold: true }); draw("HSN/SAC", 400, { bold: true, right: true }); draw("Taxable value", RIGHT, { bold: true, right: true });
  y -= 8; rule(); y -= 18;
  for (const l of inv.lines) {
    const parts = wrap(l.description, 290);
    draw(parts[0] ?? "", LEFT); draw(l.sac, 400, { right: true }); draw(rs(l.taxablePaise), RIGHT, { right: true });
    for (const extra of parts.slice(1)) { y -= 13; draw(extra, LEFT); }
    y -= 16;
  }
  y -= 2; rule(); y -= 20;

  const row = (label: string, value: string, strong = false) => {
    draw(label, 450, { right: true, bold: strong, size: strong ? 12 : 10 });
    draw(value, RIGHT, { right: true, bold: strong, size: strong ? 12 : 10 });
    y -= strong ? 20 : 16;
  };
  row("Taxable value (GST excluded)", rs(n(inv.taxable_paise)));
  if (intra) { row(`CGST ${ratePct / 2}%`, rs(n(inv.cgst_paise))); row(`SGST ${ratePct / 2}%`, rs(n(inv.sgst_paise))); }
  else row(`IGST ${ratePct}%`, rs(n(inv.igst_paise)));
  row("Total (GST included)", rs(n(inv.total_paise)), true);

  y -= 10;
  const foot = [opts.paymentRef ? `Paid online through Razorpay. Reference: ${opts.paymentRef}` : "", "All amounts in INR. GST charged in addition to the listed price.", "This is a computer-generated invoice."].filter(Boolean);
  for (const l of foot) { draw(l, LEFT, { color: MUTED }); y -= 14; }
  return pdf.save({ useObjectStreams: false });
}
