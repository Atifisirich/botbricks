import { requirePlatformAdminSession } from "@/lib/session";
import { pool } from "@/lib/db";
import { Field, Page, btn, btnDanger, cardCls, one, type SP } from "@/lib/auth/ui";
import { addDncAction, removeDncAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function GlobalDncPage({ searchParams }: { searchParams: SP }) {
  await requirePlatformAdminSession();   // layouts are not re-run on client navigation: every page checks itself
  const sp = await searchParams;
  const rows = (await pool.query("select id,phone,reason,created_at from dnc_entries where tenant_id is null order by created_at desc limit 500")).rows;
  return (
    <Page nav={false} title="Global do-not-contact list" subtitle="Applies to every tenant, on top of their own lists." flash={{ error: one(sp.error), ok: one(sp.ok) }}>
      <form action={addDncAction} className={`${cardCls} mb-4 flex flex-wrap items-end gap-2`}><Field label="Mobile number" name="phone" required /><Field label="Reason" name="reason" /><button className={btn}>Add</button></form>
      <ul className={`${cardCls} divide-y text-sm`}>{rows.map(r => <li key={r.id} className="flex items-center justify-between py-2"><span>{r.phone} <span className="text-slate-500">{r.reason}</span></span><form action={removeDncAction}><input type="hidden" name="id" value={r.id} /><button className={btnDanger}>Remove</button></form></li>)}{rows.length === 0 && <li className="py-2 text-slate-500">Empty.</li>}</ul>
    </Page>
  );
}
