import Link from "next/link";
import { requirePlatformAdminSession } from "@/lib/session";
import { pool } from "@/lib/db";
import { Field, Page, btnGhost, cardCls, one, type SP } from "@/lib/auth/ui";
import { updateProviderAction, setPremiumAction, setVoiceEngineAction } from "../actions";
import { premiumSetting, voiceEngineSetting } from "@/lib/auth/admin";
import { PREMIUM_ALL, PREMIUM_COMPANIES } from "@botbricks/channels";

export const dynamic = "force-dynamic";

export default async function ProvidersPage({ searchParams }: { searchParams: SP }) {
  await requirePlatformAdminSession();   // layouts are not re-run on client navigation: every page checks itself
  const sp = await searchParams;
  const rows = (await pool.query("select * from provider_configs order by provider")).rows;
  const engine = (await voiceEngineSetting(pool, null)) ?? "plivo";
  const premium = (await premiumSetting(pool, null)) ?? PREMIUM_ALL;
  const businesses = (await pool.query(`select t.id, t.name, s.value #>> '{}' as engine from tenants t
    left join platform_settings s on s.key = 'voice_engine:' || t.id::text order by t.name`)).rows as { id: string; name: string; engine: string | null }[];
  const label = (e: string) => (e === "sarvam" ? "Sarvam" : "Plivo");
  const select = "rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm";
  return (
    <Page nav={false} title="Voices: Plivo or Sarvam" subtitle="Choose who speaks on each business's calls. A change applies from the next call, with no need to restart a campaign." flash={{ error: one(sp.error), ok: one(sp.ok) }}>
      <p className="mb-4 text-sm"><Link className="text-brand underline" href="/admin/costs">See what each costs a minute</Link></p>
      <section className={`${cardCls} mb-4`}><h2 className="mb-2 font-medium">Each business</h2>
        <ul className="divide-y">{businesses.map(b => (
          <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div><Link className="font-medium text-brand underline" href={`/admin/tenants/${b.id}`}>{b.name}</Link><p className="text-xs text-slate-500">Now: {label(b.engine ?? engine)} voices</p></div>
            <form action={setVoiceEngineAction} className="flex items-center gap-2"><input type="hidden" name="tenantId" value={b.id} /><input type="hidden" name="from" value="providers" />
              <select aria-label={`Voices for ${b.name}`} name="engine" className={select} defaultValue={b.engine ?? "default"} key={b.engine ?? "default"}>
                <option value="default">Same as default ({label(engine)})</option><option value="plivo">Plivo</option><option value="sarvam">Sarvam</option>
              </select>
              <button className={btnGhost}>Save</button></form>
          </li>))}</ul>
        <p className="mt-2 text-xs text-slate-500">Phone calls always go over Plivo lines, and Sarvam always does the listening and thinking. This only changes the voice. Plivo has no female Telugu voice: where female Telugu is switched on for a business, its Telugu is still spoken by Sarvam.</p>
      </section>
      <form action={setVoiceEngineAction} className={`${cardCls} mb-4`}>
        <h2 className="font-medium">Default for new and unset businesses</h2>
        <p className="mb-2 mt-1 text-xs text-slate-500">Used by every business set to "Same as default" above. Plivo is the cheaper voice; Sarvam has many more voices and styles.</p>
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm" htmlFor="engine">Speak with</label>
          <select id="engine" name="engine" className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm" defaultValue={engine} key={engine}><option value="plivo">Plivo</option><option value="sarvam">Sarvam</option></select>
          <button className={btnGhost}>Save</button>
        </div>
      </form>
      <form action={setPremiumAction} className={`${cardCls} mb-4`}>
        <h2 className="font-medium">Premium voices: default for businesses not set one by one</h2>
        <p className="mb-2 mt-1 text-xs text-slate-500">Each one ticked shows as its own choice beside Standard in the agent builder. Set a business on its own page to give it different ones.</p>
        <div className="flex flex-wrap items-center gap-4" key={premium.join()}>
          {PREMIUM_COMPANIES.map(p => (
            <label key={p.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="premium" value={p.id} defaultChecked={premium.includes(p.id)} /> {p.label}: {p.company}</label>
          ))}
          <button className={btnGhost}>Save</button>
        </div>
      </form>
      <h2 className="mb-2 mt-6 font-medium">Limits</h2>
      {rows.map(p => <form key={p.id} action={updateProviderAction} className={`${cardCls} mb-2 flex flex-wrap items-end gap-2`}><input type="hidden" name="id" value={p.id} /><div className="w-32 text-sm font-medium">{p.provider}</div>
        <input type="hidden" name="cost" value={p.cost_per_unit_paise} /><Field label="Global concurrency" name="concurrency" defaultValue={p.global_concurrency} required />
        <label className="text-sm"><input type="checkbox" name="enabled" defaultChecked={p.enabled} /> Enabled</label><button className={btnGhost}>Save</button></form>)}
    </Page>
  );
}
