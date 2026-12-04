import { invoiceNumber, type Gst } from "@botbricks/core";
import type { Queryable } from "./db";
import { financialYearIst } from "./pure";
import type { BillingSettings } from "./settings";

export interface InvoiceParty { name: string; gstin?: string | null; address?: string | null; stateCode?: string | null; email?: string | null; stateName?: string | null }
export interface InvoiceLine { description: string; sac: string; taxablePaise: number }
export type InvoiceKind = "topup" | "pack" | "upgrade" | "renewal" | "other";

export interface IssueInvoiceInput {
  tenantId: string; kind: InvoiceKind; productId?: string | null; paymentId?: string | null;
  gst: Gst; gstRatePct: number; lines: InvoiceLine[]; description: string;
  buyer: InvoiceParty; seller: InvoiceParty; sac: string; now: Date;
}
export interface InvoiceRow {
  id: string; tenant_id: string; fy: string; seq: number; number: string; taxable_paise: string | number; cgst_paise: string | number;
  sgst_paise: string | number; igst_paise: string | number; total_paise: string | number; hsn_sac: string | null; description: string | null;
  issued_at: Date; kind: InvoiceKind; gst_mode: "excluded" | "included"; buyer: InvoiceParty; seller: InvoiceParty; lines: InvoiceLine[]; product_id: string | null; payment_id: string | null;
}

export const sellerParty = (s: BillingSettings): InvoiceParty => ({ name: s.businessName, gstin: s.gstin, address: s.address, stateCode: s.stateCode, stateName: s.stateName, email: s.supportEmail });

/**
 * Issue the next invoice number and insert the invoice. MUST run inside the same transaction as the payment
 * it documents: the counter row is locked until commit, so numbers are strictly sequential per FY with no gaps
 * (a rollback rolls the counter back too) and no duplicates under concurrency.
 */
export async function issueInvoice(q: Queryable, i: IssueInvoiceInput): Promise<InvoiceRow> {
  const fy = financialYearIst(i.now);
  const seq = (await q.query<{ n: number }>("select next_invoice_seq($1) as n", [fy])).rows[0]!.n;
  const number = invoiceNumber(fy, seq);
  const r = await q.query<InvoiceRow>(
    `insert into invoices(tenant_id,fy,seq,number,taxable_paise,cgst_paise,sgst_paise,igst_paise,total_paise,hsn_sac,description,issued_at,kind,product_id,payment_id,gst_mode,buyer,seller,lines)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'excluded',$16,$17,$18) returning *`,
    [i.tenantId, fy, seq, number, i.gst.taxablePaise, i.gst.cgstPaise, i.gst.sgstPaise, i.gst.igstPaise, i.gst.totalPaise, i.sac, i.description, i.now,
     i.kind, i.productId ?? null, i.paymentId ?? null, JSON.stringify(i.buyer), JSON.stringify(i.seller), JSON.stringify(i.lines)]);
  return r.rows[0]!;
}
