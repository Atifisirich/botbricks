import { requirePlatformAdminSession } from "@/lib/session";
import { pool } from "@/lib/db";
import { Field, Page, btn, btnDanger, btnGhost, cardCls, one, type SP } from "@/lib/auth/ui";
import { ADDON_KINDS } from "@/lib/auth/admin";
import { createAddonAction, createPackAction, deleteRateCardAction, saveRateCardAction, updateAddonAction, updatePackAction } from "../actions";

export const dynamic = "force-dynamic";
const rs = (p: number | string) => (Number(p) / 100).toFixed(2);

function PackFields({ p }: { p?: Record<string, any> }) {
  return <>
    <Field label="Name" name="name" defaultValue={p?.name} required /><Field label="Price (Rs/yr)" name="priceRupees" defaultValue={p ? rs(p.price_paise) : "0"} required />
    <Field label="Agents" name="maxActiveAgents" defaultValue={p?.max_active_agents ?? 1} required /><Field label="Users" name="maxUsers" defaultValue={p?.max_users ?? 1} required />
    <Field label="Concurrent" name="maxConcurrent" defaultValue={p?.max_concurrent ?? 1} required /><Field label="Bundled units" name="bundledUnits" defaultValue={p?.bundled_units ?? 0} required />
    <Field label="Included numbers" name="includedNumbers" defaultValue={p?.included_numbers ?? 0} required />
    <label className="text-sm"><input type="checkbox" name="active" defaultChecked={p ? p.active : true} /> Active</label></>;
}
function RateFields({ r }: { r?: Record<string, any> }) {
  return <><Field label="Rate (Rs/min)" name="rateRupees" defaultValue={r ? rs(r.rate_paise) : "7.00"} required /><Field label="Floor (Rs)" name="floorRupees" defaultValue={r ? rs(r.floor_paise) : "5.00"} required />
    <Field label="Pulse (sec)" name="pulseSeconds" defaultValue={r?.pulse_seconds ?? 60} required /><label className="text-sm"><input type="checkbox" name="chargeUnanswered" defaultChecked={!!r?.charge_unanswered} /> Charge unanswered</label></>;
}

export default async function CatalogPage({ searchParams }: { searchParams: SP }) {
  await requirePlatformAdminSession();   // layouts are not re-run on client navigation: every page checks itself
  const sp = await searchParams;
  const [products, packs, addons, rates] = await Promise.all([
    pool.query("select id,name from products order by sort_order"), pool.query("select * from packs order by product_id, price_paise"),
    pool.query("select * from pack_addons order by name"), pool.query("select r.*, p.name as pack_name from rate_cards r left join packs p on p.id=r.pack_id where r.tenant_id is null order by p.price_paise")]);
  const prod = products.rows as { id: string; name: string }[];
  return (
    <Page nav={false} title="Packs, add-ons and rate cards" subtitle="Prices are entered in rupees and stored as paise. Existing subscriptions keep their entitlements until renewal." flash={{ error: one(sp.error), ok: one(sp.ok) }}>
      <h2 className="mb-2 text-lg font-medium">Packs</h2>
      {packs.rows.map(p => <form key={p.id} action={updatePackAction} className={`${cardCls} mb-2 flex flex-wrap items-end gap-2`}><input type="hidden" name="id" value={p.id} /><PackFields p={p} /><button className={btnGhost}>Save</button></form>)}
      <form action={createPackAction} className={`${cardCls} mb-8 flex flex-wrap items-end gap-2`}>
        <select name="productId" className="rounded border px-2 py-2 text-sm">{prod.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select><Field label="Slug" name="slug" required /><PackFields /><button className={btn}>Create pack</button></form>
      <h2 className="mb-2 text-lg font-medium">Add-ons</h2>
      <p className="mb-2 text-xs text-slate-500">Prices are per year. A pack&apos;s included numbers are landlines; a mobile number takes the place of one, so the customer pays the mobile price minus the landline price for it.</p>
      {addons.rows.map(a => <form key={a.id} action={updateAddonAction} className={`${cardCls} mb-2 flex flex-wrap items-end gap-2`}><input type="hidden" name="id" value={a.id} /><span className="self-center rounded bg-slate-100 px-2 py-1 text-xs">{ADDON_KINDS[a.kind as keyof typeof ADDON_KINDS] ?? a.kind}</span><Field label="Name" name="name" defaultValue={a.name} required />{a.kind === "agent" ? <Field label="Extra agents" name="extraAgents" defaultValue={a.extra_agents} required /> : <input type="hidden" name="extraAgents" value={1} />}<Field label="Price (Rs/yr)" name="priceRupees" defaultValue={rs(a.price_paise)} required /><button className={btnGhost}>Save</button></form>)}
      <form action={createAddonAction} className={`${cardCls} mb-8 flex flex-wrap items-end gap-2`}><select name="productId" className="rounded border px-2 py-2 text-sm">{prod.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select><select name="kind" aria-label="Add-on type" className="rounded border px-2 py-2 text-sm">{Object.entries(ADDON_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select><Field label="Name" name="name" required /><Field label="Extra agents (agent add-ons)" name="extraAgents" defaultValue={1} required /><Field label="Price (Rs/yr)" name="priceRupees" required /><button className={btn}>Create add-on</button></form>
      <h2 className="mb-2 text-lg font-medium">Rate cards (platform defaults; per-pack)</h2>
      {rates.rows.map(r => <div key={r.id} className={`${cardCls} mb-2`}><div className="mb-1 text-xs text-slate-500">{r.pack_name ?? "All packs"}</div><div className="flex flex-wrap items-end gap-2">
        <form action={saveRateCardAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="id" value={r.id} /><input type="hidden" name="productId" value={r.product_id} /><RateFields r={r} /><button className={btnGhost}>Save</button></form>
        <form action={deleteRateCardAction}><input type="hidden" name="id" value={r.id} /><button className={btnDanger}>Delete</button></form></div></div>)}
      <form action={saveRateCardAction} className={`${cardCls} flex flex-wrap items-end gap-2`}>
        <select name="productId" className="rounded border px-2 py-2 text-sm">{prod.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <select name="packId" className="rounded border px-2 py-2 text-sm"><option value="">All packs</option>{packs.rows.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select><RateFields /><button className={btn}>Add rate card</button></form>
    </Page>
  );
}
