import { requirePlatformAdminSession } from "@/lib/session";
import { pool } from "@/lib/db";
import { Field, Page, btnGhost, cardCls, one, type SP } from "@/lib/auth/ui";
import { updateProviderAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function ProvidersPage({ searchParams }: { searchParams: SP }) {
  await requirePlatformAdminSession();   // layouts are not re-run on client navigation: every page checks itself
  const sp = await searchParams;
  const rows = (await pool.query("select * from provider_configs order by provider")).rows;
  return (
    <Page nav={false} title="Providers" subtitle="Cost per unit (paise per minute) feeds margin reporting; global concurrency caps simultaneous calls platform-wide. API keys live in environment variables, never here." flash={{ error: one(sp.error), ok: one(sp.ok) }}>
      {rows.map(p => <form key={p.id} action={updateProviderAction} className={`${cardCls} mb-2 flex flex-wrap items-end gap-2`}><input type="hidden" name="id" value={p.id} /><div className="w-32 text-sm font-medium">{p.provider}</div>
        <Field label="Cost / unit (paise)" name="cost" defaultValue={p.cost_per_unit_paise} required /><Field label="Global concurrency" name="concurrency" defaultValue={p.global_concurrency} required />
        <label className="text-sm"><input type="checkbox" name="enabled" defaultChecked={p.enabled} /> Enabled</label><button className={btnGhost}>Save</button></form>)}
    </Page>
  );
}
