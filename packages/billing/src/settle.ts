import type { Gst } from "@botbricks/core";
import { payBill } from "./bills";
import { withTx, systemClock, type Tx } from "./db";
import { issueInvoice, sellerParty, type InvoiceKind, type InvoiceRow } from "./invoices";
import { planExtrasLabel, type BillingDeps } from "./orders";
import { loadSettings, type BillingSettings } from "./settings";
import { applyUpgrade, getPack, latestSubscription, startTerm } from "./subscriptions";

export interface PaymentRow {
  id: string; tenant_id: string; provider_order_id: string; provider_payment_id: string | null; purpose: "topup" | "pack" | "upgrade" | "renewal" | "bill"; bill_id: string | null;
  product_id: string | null; pack_id: string | null; extra_agents: number; extra_landlines: number; mobile_numbers: number; base_paise: string | number; gst_paise: string | number; total_paise: string | number;
  status: "created" | "paid" | "failed"; extra_payment_ids: string[]; invoice_id: string | null; paid_at: Date | null;
}
export type Settled =
  | { ok: true; payment: PaymentRow; alreadySettled: boolean; invoice: InvoiceRow | null }
  | { ok: false; error: string; pending?: boolean };

/** GST breakdown from the amounts stored on the payment (so it matches exactly what Razorpay charged). */
export function storedGst(base: number, gstPaise: number, intraState: boolean): Gst {
  if (intraState) { const c = Math.floor(gstPaise / 2); return { taxablePaise: base, cgstPaise: c, sgstPaise: gstPaise - c, igstPaise: 0, totalPaise: base + gstPaise }; }
  return { taxablePaise: base, cgstPaise: 0, sgstPaise: 0, igstPaise: gstPaise, totalPaise: base + gstPaise };
}

/**
 * Credit an order exactly once. The browser (checkout signature) and Razorpay's webhook both call this,
 * in either order and possibly repeatedly: the provider is asked what really happened, and the database
 * transaction locks the payment row so only the first caller applies it. Second payments on a settled
 * order are recorded in extra_payment_ids (money to refund) and never credited.
 */
export async function settlePayment(d: BillingDeps, orderId: string, paymentId: string): Promise<Settled> {
  const now = (d.clock ?? systemClock)();
  const known = (await d.db.query<PaymentRow>("select * from payments where provider_order_id=$1", [orderId])).rows[0];
  if (!known) return { ok: false, error: "Payment order not found." };

  let p = await d.provider.fetchPayment(paymentId);
  if (p.orderId !== orderId || p.amountPaise !== Number(known.total_paise) || p.currency !== "INR") return { ok: false, error: "This payment does not match the order." };
  if (p.status === "authorized") {
    // Someone else (auto-capture) may capture it first; the fetch after says what happened.
    await d.provider.capture(paymentId, Number(known.total_paise)).catch(() => null);
    p = await d.provider.fetchPayment(paymentId);
  }
  if (p.status !== "captured") return { ok: false, pending: true, error: "The payment is not complete yet." };

  const settings = await loadSettings(d.db);
  return withTx(d.db, async (c) => {
    const pay = (await c.query<PaymentRow>("select * from payments where id=$1 for update", [known.id])).rows[0]!;
    if (pay.status === "paid") {
      if (pay.provider_payment_id !== paymentId && !pay.extra_payment_ids.includes(paymentId)) {
        const u = await c.query<PaymentRow>("update payments set extra_payment_ids = extra_payment_ids || $2::text[] where id=$1 returning *", [pay.id, [paymentId]]);
        return { ok: true, payment: u.rows[0]!, alreadySettled: true, invoice: null } as Settled;
      }
      return { ok: true, payment: pay, alreadySettled: true, invoice: null } as Settled;
    }
    const invoice = await applyPayment(c, pay, settings, now);
    const u = await c.query<PaymentRow>("update payments set status='paid', provider_payment_id=$2, paid_at=$3, invoice_id=$4 where id=$1 returning *", [pay.id, paymentId, now, invoice.id]);
    return { ok: true, payment: u.rows[0]!, alreadySettled: false, invoice } as Settled;
  });
}

async function applyPayment(c: Tx, pay: PaymentRow, s: BillingSettings, now: Date): Promise<InvoiceRow> {
  // A bill is for what the business already has: nothing to credit or start.
  if (pay.purpose === "bill") return payBill(c, pay.bill_id!, "Razorpay", pay.id, now);
  const tenant = (await c.query<{ name: string; gstin: string | null; state_code: string | null; address: string | null; billing_email: string | null }>("select name,gstin,state_code,address,billing_email from tenants where id=$1", [pay.tenant_id])).rows[0]!;
  const buyerState = tenant.state_code || s.stateCode;
  const base = Number(pay.base_paise);
  const gst = storedGst(base, Number(pay.gst_paise), buyerState === s.stateCode);
  let description: string; let kind: InvoiceKind = "other";

  if (pay.purpose === "topup") {
    await creditWallet(c, pay, base, now);
    kind = "topup"; description = "Prepaid wallet credit (AI agent usage)";
  } else {
    const pack = (await getPack(c, pay.pack_id!))!;
    const prod = (await c.query<{ name: string }>("select name from products where id=$1", [pack.product_id])).rows[0]!;
    const extra = pay.extra_agents;
    const numbers = { extraLandlines: pay.extra_landlines ?? 0, mobileNumbers: pay.mobile_numbers ?? 0 };
    if (pay.purpose === "upgrade") {
      await applyUpgrade(c, { tenantId: pay.tenant_id, productId: pack.product_id, packId: pack.id, extraAgents: extra, numbers, now });
      description = `${prod.name} - upgrade to ${pack.name}${planExtrasLabel(extra, numbers.extraLandlines, numbers.mobileNumbers)} (pro-rated for remaining term)`;
    } else {
      const chain = pay.purpose === "renewal" ? await latestSubscription(c, pay.tenant_id, pack.product_id) : null;
      await startTerm(c, { tenantId: pay.tenant_id, productId: pack.product_id, packId: pack.id, extraAgents: extra, numbers, now, chainFrom: chain });
      description = `${prod.name} - ${pack.name} pack, 12 months${planExtrasLabel(extra, numbers.extraLandlines, numbers.mobileNumbers)}${pay.purpose === "renewal" ? " (renewal)" : ""}`;
    }
    kind = pay.purpose;
  }
  return issueInvoice(c, {
    tenantId: pay.tenant_id, kind, productId: pay.product_id, paymentId: pay.id, gst, gstRatePct: s.gstRatePct, description, sac: s.sacCode, now,
    lines: [{ description, sac: s.sacCode, taxablePaise: base }],
    buyer: { name: tenant.name, gstin: tenant.gstin, address: tenant.address, stateCode: buyerState, email: tenant.billing_email },
    seller: sellerParty(s),
  });
}

/** Credit the wallet once. wallet_transactions(kind, ref_type, ref_id) is unique, so a replay cannot double-credit even outside the row lock. */
export async function creditWallet(c: Tx, pay: Pick<PaymentRow, "tenant_id" | "provider_order_id">, creditPaise: number, now: Date): Promise<boolean> {
  await c.query("insert into wallets(tenant_id) values ($1) on conflict do nothing", [pay.tenant_id]);
  const w = (await c.query<{ balance_paise: string }>("select balance_paise from wallets where tenant_id=$1 for update", [pay.tenant_id])).rows[0]!;
  const after = Number(w.balance_paise) + creditPaise;
  const ins = await c.query(
    `insert into wallet_transactions(tenant_id,amount_paise,kind,ref_type,ref_id,balance_after_paise,created_at) values ($1,$2,'topup','payment',$3,$4,$5) on conflict (kind,ref_type,ref_id) do nothing returning id`,
    [pay.tenant_id, creditPaise, pay.provider_order_id, after, now]);
  if (!ins.rowCount) return false;
  await c.query("update wallets set balance_paise=$2 where tenant_id=$1", [pay.tenant_id, after]);
  return true;
}
