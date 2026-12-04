import Link from "next/link";
import { loadSettings } from "@botbricks/billing";
import { pool } from "@/lib/db";
import { getSession } from "@/lib/session";
import { Banner } from "../../../agents/ui";
import { saveSellerAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Seller billing details" };

export default async function SellerBilling({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams, s = await getSession();
  if (!s.isPlatformAdmin) return (
    <main className="page"><div className="empty mx-auto max-w-xl"><h1 className="page-title">Super admin only</h1><p className="page-sub">You do not have access to platform settings.</p><Link href="/" className="btn-secondary mt-4">Go home</Link></div></main>
  );
  const st = await loadSettings(pool as never);
  return (
    <main className="page max-w-2xl">
      <h1 className="page-title">Seller billing details</h1>
      <p className="page-sub">Printed on every GST invoice as the seller. The state code decides CGST and SGST versus IGST.</p>
      <Banner msg={sp.ok} error={sp.error} />
      <form action={saveSellerAction} className="card mt-4 space-y-4">
        <div><label htmlFor="business_name" className="label">Legal business name</label><input id="business_name" name="business_name" required maxLength={120} defaultValue={st.businessName} className="input" /></div>
        <div><label htmlFor="address" className="label">Registered address</label><textarea id="address" name="address" rows={3} maxLength={400} defaultValue={st.address} className="input" /></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><label htmlFor="gstin" className="label">GSTIN</label><input id="gstin" name="gstin" maxLength={15} defaultValue={st.gstin} className="input uppercase" placeholder="36ABCDE1234F1Z5" /><p className="hint">Leave empty while unregistered.</p></div>
          <div><label htmlFor="state_code" className="label">State code</label><input id="state_code" name="state_code" required inputMode="numeric" pattern="[0-9]{2}" maxLength={2} defaultValue={st.stateCode} className="input" /><p className="hint">36 is Telangana.</p></div>
        </div>
        <div><label htmlFor="support_email" className="label">Support email</label><input id="support_email" name="support_email" type="email" defaultValue={st.supportEmail} className="input" /></div>
        <button className="btn-primary">Save</button>
      </form>
    </main>
  );
}
