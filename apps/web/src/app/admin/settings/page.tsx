import { requirePlatformAdminSession } from "@/lib/session";
import Link from "next/link";
import { loadSettings } from "@botbricks/billing";
import { pool } from "@/lib/db";
import { stateOptions } from "@/lib/auth/BusinessFields";
import { Field, Page, btn, cardCls, inputCls, labelCls, one, type SP } from "@/lib/auth/ui";
import { updateSellerAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function SellerPage({ searchParams }: { searchParams: SP }) {
  await requirePlatformAdminSession();   // layouts are not re-run on client navigation: every page checks itself
  const sp = await searchParams;
  const s = await loadSettings(pool as never);
  return (
    <Page nav={false} title="Seller details" subtitle={<>Printed on GST invoices. Invoices and margins are under <Link className="text-brand underline" href="/admin/finance">Finance</Link>.</>} flash={{ error: one(sp.error), ok: one(sp.ok) }}>
      <form action={updateSellerAction} className={`${cardCls} space-y-3`}>
        <Field label="Legal name" name="businessName" defaultValue={s.businessName} required /><Field label="Address" name="address" defaultValue={s.address} />
        <label className="block"><span className={labelCls}>State</span><select name="stateCode" defaultValue={s.stateCode} className={inputCls}>{stateOptions()}</select></label>
        <Field label="GSTIN" name="gstin" defaultValue={s.gstin} /><Field label="Support email" name="supportEmail" defaultValue={s.supportEmail} /><button className={btn}>Save</button></form>
    </Page>
  );
}
