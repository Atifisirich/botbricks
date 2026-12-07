import { requirePlatformAdminSession } from "@/lib/session";
import { pool } from "@/lib/db";
import { Field, Page, btnGhost, cardCls, one, type SP } from "@/lib/auth/ui";
import { updateProviderAction, setVoiceEngineAction } from "../actions";
import { voiceEngineSetting } from "@/lib/auth/admin";

export const dynamic = "force-dynamic";

export default async function ProvidersPage({ searchParams }: { searchParams: SP }) {
  await requirePlatformAdminSession();   // layouts are not re-run on client navigation: every page checks itself
  const sp = await searchParams;
  const rows = (await pool.query("select * from provider_configs order by provider")).rows;
  const engine = (await voiceEngineSetting(pool, null)) ?? "plivo";
  return (
    <Page nav={false} title="Providers" subtitle="Cost per unit (paise per minute) feeds margin reporting; global concurrency caps simultaneous calls platform-wide. API keys live in environment variables, never here." flash={{ error: one(sp.error), ok: one(sp.ok) }}>
      <form action={setVoiceEngineAction} className={`${cardCls} mb-4`}>
        <h2 className="font-medium">Voices for all businesses</h2>
        <p className="mb-2 mt-1 text-xs text-slate-500">Plivo: a different voice for each language, same gender, cheapest. Sarvam: one voice for every language, speech costs about 4.6 times as much. A business with its own choice (on its page under Businesses) keeps it.</p>
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm" htmlFor="engine">Speak with</label>
          <select id="engine" name="engine" className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm" defaultValue={engine} key={engine}><option value="plivo">Plivo</option><option value="sarvam">Sarvam</option></select>
          <button className={btnGhost}>Save</button>
        </div>
      </form>
      {rows.map(p => <form key={p.id} action={updateProviderAction} className={`${cardCls} mb-2 flex flex-wrap items-end gap-2`}><input type="hidden" name="id" value={p.id} /><div className="w-32 text-sm font-medium">{p.provider}</div>
        <Field label="Cost / unit (paise)" name="cost" defaultValue={p.cost_per_unit_paise} required /><Field label="Global concurrency" name="concurrency" defaultValue={p.global_concurrency} required />
        <label className="text-sm"><input type="checkbox" name="enabled" defaultChecked={p.enabled} /> Enabled</label><button className={btnGhost}>Save</button></form>)}
    </Page>
  );
}
