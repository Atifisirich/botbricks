"use server";
import { cancelBill, createCreditsBill, createPackBill, createUsageBill, formatInr, markBillPaid, sendBill, setBillReminder, type BillTerms } from "@botbricks/billing";
import { guarded, str } from "@/lib/auth/action";
import { rupeesToPaise } from "@/lib/auth/admin";
import { EMAIL_RE, UserError, cleanName, cleanTaxIdentity, isUuid, optText, writeAudit } from "@/lib/auth/common";
import { pool } from "@/lib/db";
import { tellBusiness } from "@/lib/notify";
import { requirePlatformAdminSession } from "@/lib/session";

/** Money and bills are the owner's alone, checked on every action. */
async function run(f: FormData, fn: (tenantId: string, userId: string) => Promise<string>): Promise<never> {
  const tenantId = str(f, "tenantId");
  return guarded(`/studio/businesses/${isUuid(tenantId) ? tenantId : ""}/invoices`, async () => {
    const s = await requirePlatformAdminSession();
    if (!isUuid(tenantId)) throw new UserError("Unknown business.");
    return { ok: await fn(tenantId, s.userId) };
  });
}
const audit = (userId: string, tenantId: string, action: string, targetId: string | null, meta: Record<string, unknown> = {}) =>
  writeAudit(pool, { userId, tenantId }, action, "bill", targetId, meta);

export async function saveClientDetailsAction(f: FormData) {
  return run(f, async (tenantId, userId) => {
    const name = cleanName(str(f, "name"), "Business name");
    const { stateCode, gstin } = cleanTaxIdentity(str(f, "stateCode"), str(f, "gstin"));
    const email = str(f, "billingEmail").trim();
    if (email && !EMAIL_RE.test(email)) throw new UserError("Enter a valid billing email.");
    await pool.query("update tenants set name=$2, address=$3, gstin=$4, state_code=$5, billing_email=$6 where id=$1", [tenantId, name, optText(str(f, "address")), gstin, stateCode, email || null]);
    await audit(userId, tenantId, "admin.billing_details", tenantId);
    return "Billing details saved. New invoices use them.";
  });
}

function terms(f: FormData, userId: string): BillTerms {
  const raw = str(f, "discount").trim();
  return {
    dueDate: str(f, "dueDate"), note: str(f, "note").slice(0, 500), discountLabel: str(f, "discountLabel").slice(0, 80), createdBy: userId,
    discountPaise: raw ? Number(rupeesToPaise(raw, "Discount")) : 0, remindEveryDays: Number(str(f, "remind") || "3"),
  };
}
export async function createPackBillAction(f: FormData) {
  return run(f, async (tenantId, userId) => {
    const b = await createPackBill(pool as never, tenantId, str(f, "subscriptionId"), terms(f, userId));
    await audit(userId, tenantId, "admin.bill_drafted", b.id, { number: b.number, total_paise: b.totalPaise, discount_paise: b.discountPaise });
    return `Draft ${b.number} made for ${formatInr(b.totalPaise)}. Check the PDF, then send it.`;
  });
}
export async function createCreditsBillAction(f: FormData) {
  return run(f, async (tenantId, userId) => {
    const b = await createCreditsBill(pool as never, tenantId, terms(f, userId));
    await audit(userId, tenantId, "admin.bill_drafted", b.id, { number: b.number, total_paise: b.totalPaise, discount_paise: b.discountPaise });
    return `Draft ${b.number} made for ${formatInr(b.totalPaise)}. Check the PDF, then send it.`;
  });
}
export async function createUsageBillAction(f: FormData) {
  return run(f, async (tenantId, userId) => {
    const b = await createUsageBill(pool as never, tenantId, str(f, "from"), str(f, "to"), terms(f, userId));
    await audit(userId, tenantId, "admin.bill_drafted", b.id, { number: b.number, total_paise: b.totalPaise, discount_paise: b.discountPaise });
    return `Draft ${b.number} made for ${formatInr(b.totalPaise)}. Check the PDF, then send it.`;
  });
}
export async function sendBillAction(f: FormData) {
  return run(f, async (tenantId, userId) => {
    const b = await sendBill(pool as never, tenantId, str(f, "billId"));
    await audit(userId, tenantId, "admin.bill_sent", b.id, { number: b.number });
    await tellBusiness(tenantId, `Payment due: ${b.number}, ${formatInr(b.totalPaise)}`, [`${b.title}: ${formatInr(b.totalPaise)}, pay by ${b.dueDate}.`], "/billing");
    return `${b.number} is now visible to the business.`;
  });
}
export async function cancelBillAction(f: FormData) {
  return run(f, async (tenantId, userId) => {
    await cancelBill(pool as never, tenantId, str(f, "billId"));
    await audit(userId, tenantId, "admin.bill_cancelled", str(f, "billId"));
    return "Cancelled. The business no longer sees it.";
  });
}
export async function markBillPaidAction(f: FormData) {
  return run(f, async (tenantId, userId) => {
    await markBillPaid(pool as never, tenantId, str(f, "billId"), str(f, "how").slice(0, 200));
    await audit(userId, tenantId, "admin.bill_marked_paid", str(f, "billId"), { how: str(f, "how").slice(0, 200) });
    return "Marked as paid. The tax invoice has been made.";
  });
}
export async function setBillReminderAction(f: FormData) {
  return run(f, async (tenantId) => {
    await setBillReminder(pool as never, tenantId, str(f, "billId"), Number(str(f, "remind")));
    return "Reminder setting saved.";
  });
}
