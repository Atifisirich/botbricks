import { pool } from "@/lib/db";
import { getSession } from "@/lib/session";
import { getBusinessProfile } from "@/lib/auth/tenancy";
import { stateOptions } from "@/lib/auth/BusinessFields";
import { Field, Page, btn, cardCls, inputCls, labelCls, one, type SP } from "@/lib/auth/ui";
import { updateBusinessAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function BusinessPage({ searchParams }: { searchParams: SP }) {
  const s = await getSession(); const sp = await searchParams;
  const b = await getBusinessProfile(pool, s.tenantId);
  if (!b) return <Page title="Business profile">No business selected.</Page>;
  const isAdmin = s.role === "tenant_admin";
  return (
    <Page title="Business profile" subtitle={`${b.categoryName ?? "Business"}. These details appear on your GST invoices; the state decides CGST/SGST vs IGST.`} flash={{ error: one(sp.error), ok: one(sp.ok) }}>
      <form action={updateBusinessAction} className={`${cardCls} space-y-3`}>
        <fieldset disabled={!isAdmin} className="space-y-3">
          <Field label="Legal / business name" name="name" defaultValue={b.name} required />
          <label className="block"><span className={labelCls}>State</span><select name="stateCode" defaultValue={b.stateCode ?? "36"} className={inputCls}>{stateOptions()}</select></label>
          <Field label="GSTIN" name="gstin" defaultValue={b.gstin} hint="Optional. Must start with the state's two-digit code." />
          <Field label="Registered address" name="address" defaultValue={b.address} />
          <Field label="Billing email" name="billingEmail" type="email" defaultValue={b.billingEmail} hint="Invoices and payment reminders are sent here." />
        </fieldset>
        {isAdmin ? <button className={btn}>Save</button> : <p className="text-sm text-slate-600">Only a tenant admin can change these details.</p>}
      </form>
    </Page>
  );
}
