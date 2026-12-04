import { pool } from "@/lib/db";
import { GST_STATES } from "./common";
import { Field, inputCls, labelCls } from "./ui";

export const stateOptions = () => Object.entries(GST_STATES).map(([code, name]) => <option key={code} value={code}>{name} ({code})</option>);

/** Business name, category (from business_categories), GST state and optional GSTIN: shared by signup and onboarding. */
export default async function BusinessFields() {
  const cats = (await pool.query("select id,name from business_categories where hidden=false order by sort_order,name")).rows as { id: string; name: string }[];
  return (
    <>
      <Field label="Business name" name="businessName" required autoComplete="organization" />
      <label className="block"><span className={labelCls}>Business category</span>
        <select name="category" required defaultValue="" className={inputCls}><option value="" disabled>Choose one</option>{cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label className="block"><span className={labelCls}>State (for GST)</span>
        <select name="stateCode" required defaultValue="36" className={inputCls}>{stateOptions()}</select></label>
      <Field label="GSTIN (optional)" name="gstin" placeholder="36ABCDE1234F1Z5" hint="Shown on your invoices. You can add it later in Settings." />
    </>
  );
}
