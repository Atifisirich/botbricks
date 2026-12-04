import { requirePlatformAdminSession } from "@/lib/session";
import { pool } from "@/lib/db";
import { Field, Page, btn, btnGhost, cardCls, inputCls, one, type SP } from "@/lib/auth/ui";
import { saveCategoryAction, saveTemplateAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function CategoriesPage({ searchParams }: { searchParams: SP }) {
  await requirePlatformAdminSession();   // layouts are not re-run on client navigation: every page checks itself
  const sp = await searchParams;
  const [cats, tpls, prods] = await Promise.all([pool.query("select * from business_categories order by sort_order,name"), pool.query("select * from templates order by sort_order,name"), pool.query("select id,name from products order by sort_order")]);
  return (
    <Page nav={false} title="Business categories and templates" subtitle="Hidden categories disappear from signup; hidden templates from the agent builder." flash={{ error: one(sp.error), ok: one(sp.ok) }}>
      {cats.rows.map(c => (
        <section key={c.id} className={`${cardCls} mb-4`}>
          <form action={saveCategoryAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="id" value={c.id} /><Field label={`Name (${c.slug})`} name="name" defaultValue={c.name} required /><Field label="Order" name="sortOrder" defaultValue={c.sort_order} />
            <label className="text-sm"><input type="checkbox" name="hidden" defaultChecked={c.hidden} /> Hidden</label><button className={btnGhost}>Save</button></form>
          {tpls.rows.filter(t => t.category_id === c.id).map(t => (
            <details key={t.id} className="mt-2 border-t pt-2 text-sm"><summary className="cursor-pointer">{t.name}{t.hidden ? " (hidden)" : ""}</summary>
              <form action={saveTemplateAction} className="mt-2 space-y-2"><input type="hidden" name="id" value={t.id} /><Field label="Name" name="name" defaultValue={t.name} required /><Field label="Description" name="description" defaultValue={t.description} /><Field label="Order" name="sortOrder" defaultValue={t.sort_order} />
                <textarea name="spec" rows={8} defaultValue={JSON.stringify(t.spec, null, 2)} className={`${inputCls} font-mono text-xs`} /><label><input type="checkbox" name="hidden" defaultChecked={t.hidden} /> Hidden</label> <button className={btnGhost}>Save template</button></form></details>))}
        </section>))}
      <section className={cardCls}><h2 className="mb-2 font-medium">New category</h2><form action={saveCategoryAction} className="flex flex-wrap items-end gap-2"><Field label="Slug" name="slug" required /><Field label="Name" name="name" required /><Field label="Order" name="sortOrder" defaultValue={0} /><button className={btn}>Create</button></form></section>
      <section className={`${cardCls} mt-4`}><h2 className="mb-2 font-medium">New template</h2><form action={saveTemplateAction} className="space-y-2">
        <div className="flex gap-2"><select name="categoryId" className={inputCls}>{cats.rows.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select><select name="productId" className={inputCls}>{prods.rows.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
        <Field label="Name" name="name" required /><Field label="Description" name="description" /><textarea name="spec" rows={6} required placeholder="{ ...template spec JSON... }" className={`${inputCls} font-mono text-xs`} /><button className={btn}>Create template</button></form></section>
    </Page>
  );
}
