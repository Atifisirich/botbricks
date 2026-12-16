import { PDFDocument, rgb } from "pdf-lib";
import { drawText, loadPdfFonts, wrap } from "@botbricks/pdf-text";
import type { Bill } from "./bills";
import { drawBotBricksBrand } from "./brand-pdf";
import { pdfSafe } from "./invoice-pdf";
import { formatInr } from "./pure";

const INK = rgb(0.06, 0.09, 0.16), MUTED = rgb(0.39, 0.45, 0.55), RULE = rgb(0.89, 0.91, 0.94), BRAND = rgb(0.31, 0.27, 0.9);
const LEFT = 48, RIGHT = 547, BOTTOM = 60;
const day = (d: string | Date) => new Date(d).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "long", year: "numeric" });

/** The proforma invoice a business downloads before paying. */
export async function renderBillPdf(bill: Bill): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(bill.number);
  const fonts = await loadPdfFonts(pdf, JSON.stringify([bill.seller, bill.buyer, bill.lines, bill.note, bill.rates, bill.discountLabel, bill.title]));
  let page = pdf.addPage([595.28, 841.89]), y = 785;
  const draw = (s: string, x: number, o: { bold?: boolean; size?: number; color?: ReturnType<typeof rgb>; right?: boolean } = {}) =>
    drawText(page, pdfSafe(s), { x, y, size: o.size ?? 10, fonts, bold: o.bold, color: o.color ?? INK, right: o.right });
  const rule = () => page.drawLine({ start: { x: LEFT, y }, end: { x: RIGHT, y }, thickness: 1, color: RULE });
  const room = (need: number) => { if (y - need < BOTTOM) { page = pdf.addPage([595.28, 841.89]); y = 785; } };
  const para = (s: string, width = 440, color = MUTED) => { for (const l of wrap(pdfSafe(s), width, 10, fonts)) { room(13); draw(l, LEFT, { color }); y -= 13; } };

  drawBotBricksBrand(page, LEFT, 808, 36);
  draw("PROFORMA INVOICE", RIGHT, { bold: true, size: 15, color: BRAND, right: true });
  y -= 17; draw(bill.number, RIGHT, { bold: true, size: 11, right: true });
  y -= 14; draw(`Date: ${day(bill.sentAt ?? bill.createdAt)}`, RIGHT, { right: true, color: MUTED });
  y -= 14; draw(bill.status === "paid" ? "PAID" : bill.status === "draft" ? "DRAFT" : `Pay by ${day(bill.dueDate)}`, RIGHT, { right: true, bold: true });
  const rightEnd = y; y = 756;
  draw(`A unit of ${bill.seller.name}`, LEFT, { bold: true, size: 10 }); y -= 14;
  para(bill.seller.address ?? "", 320);
  if (bill.seller.gstin) para(`GSTIN: ${bill.seller.gstin}`);
  y = Math.min(y, rightEnd);
  y -= 8; rule(); y -= 18;
  draw("Billed to", LEFT, { color: MUTED }); y -= 15;
  draw(bill.buyer.name, LEFT, { bold: true, size: 11 }); y -= 14;
  if (bill.buyer.address) para(bill.buyer.address, 320);
  if (bill.buyer.gstin) para(`GSTIN: ${bill.buyer.gstin}`);
  y -= 8; rule(); y -= 16;
  draw(bill.title, LEFT, { bold: true }); draw("Amount", RIGHT, { bold: true, right: true });
  y -= 8; rule(); y -= 18;
  for (const l of bill.lines) {
    room(40);
    const parts = wrap(pdfSafe(l.description), 360, 10, fonts);
    draw(parts[0] ?? "", LEFT); draw(formatInr(l.amountPaise), RIGHT, { right: true }); y -= 13;
    for (const extra of parts.slice(1)) { draw(extra, LEFT); y -= 13; }
    if (l.detail) para(l.detail, 360);
    y -= 5;
  }
  room(110); rule(); y -= 18;
  const row = (label: string, paise: number, strong = false) => {
    draw(label, 450, { right: true, bold: strong, size: strong ? 12 : 10 }); draw(formatInr(paise), RIGHT, { right: true, bold: strong, size: strong ? 12 : 10 }); y -= strong ? 20 : 16;
  };
  if (bill.discountPaise) row(bill.discountLabel ?? "Discount", -bill.discountPaise);
  row("Taxable value", bill.taxablePaise);
  if (bill.cgstPaise) { row(`CGST ${bill.gstRatePct / 2}%`, bill.cgstPaise); row(`SGST ${bill.gstRatePct / 2}%`, bill.sgstPaise); }
  if (bill.igstPaise) row(`IGST ${bill.gstRatePct}%`, bill.igstPaise);
  row(bill.status === "paid" ? "Total paid" : "Total due", bill.totalPaise, true);
  y -= 10;
  if (bill.note) { para(bill.note, 480, INK); y -= 8; }
  if (bill.rates.length) { room(70); draw("Your call rates", LEFT, { bold: true }); y -= 14; for (const r of bill.rates) para(r, 480); y -= 8; }
  para("This is a proforma invoice. The tax invoice is issued when payment is received.", 480);
  return pdf.save({ useObjectStreams: false });
}
