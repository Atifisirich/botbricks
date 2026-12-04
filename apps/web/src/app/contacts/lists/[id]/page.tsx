import Link from "next/link";
import { notFound } from "next/navigation";
import { Shell, Empty, Pager, btn, btnDanger, btnGhost, card, first, input, label, pageParam, type SearchParams } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { getList, listContacts, listSegments } from "@/lib/contacts/lists";
import { addContactAction, deleteContactAction, deleteListAction, updateListAction } from "./actions";

export const dynamic = "force-dynamic";
const PAGE = 50;

export default async function ListPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params; const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  const list = await getList(db, ctx.tenantId, id, ctx.branchIds);
  if (!list) notFound();
  const q = first(sp.q), tag = first(sp.tag), page = pageParam(sp.page);
  const [{ rows, total }, segments] = await Promise.all([listContacts(db, ctx.tenantId, { listId: id, q, tag, page, pageSize: PAGE }, ctx.branchIds), listSegments(db, ctx.tenantId, id, ctx.branchIds)]);
  const canWrite = ctx.role !== "viewer";
  const customKeys = [...new Set(rows.flatMap(r => Object.keys(r.custom ?? {})))].slice(0, 6);
  return (
    <Shell title={list.name} back={{ href: "/contacts", label: "All lists" }} flash={{ error: first(sp.error), ok: first(sp.ok) }}
      subtitle={`${list.contacts.toLocaleString("en-IN")} contacts${list.tags.length ? ` · tags: ${list.tags.join(", ")}` : ""}`}
      actions={<>{canWrite && <Link className={btn} href={`/contacts/import?list=${id}`}>Import more</Link>}<Link className={btnGhost} href={`/campaigns/new?list=${id}`}>New campaign</Link></>}>
      {segments.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm"><span className="text-slate-600">Segments:</span>
          <Link href={`/contacts/lists/${id}`} className={`rounded-full border px-3 py-1 ${!tag ? "border-brand bg-brand text-white" : "border-slate-300 bg-white"}`}>All</Link>
          {segments.map(s => <Link key={s.tag} href={`/contacts/lists/${id}?tag=${encodeURIComponent(s.tag)}`} className={`rounded-full border px-3 py-1 ${tag === s.tag ? "border-brand bg-brand text-white" : "border-slate-300 bg-white"}`}>{s.tag} ({s.contacts})</Link>)}
        </div>)}
      <form className="mb-3 flex gap-2" action={`/contacts/lists/${id}`}>
        {tag && <input type="hidden" name="tag" value={tag} />}
        <input className={input} name="q" defaultValue={q} placeholder="Search by name or phone" aria-label="Search contacts" />
        <button className={btnGhost}>Search</button>
      </form>
      {rows.length === 0 ? <Empty title={q || tag ? "No contacts match" : "This list is empty"}>{!q && !tag && "Import a file or add a contact below."}</Empty> : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600"><tr><th className="p-3">Name</th><th className="p-3">Phone</th>{customKeys.map(k => <th key={k} className="p-3">{`{{${k}}}`}</th>)}<th className="p-3">Tags</th>{canWrite && <th className="p-3" />}</tr></thead>
            <tbody>{rows.map(c => (
              <tr key={c.id} className="border-t border-slate-100">
                <td className="p-3">{c.name}</td><td className="p-3 whitespace-nowrap">{c.phone}</td>
                {customKeys.map(k => <td key={k} className="p-3">{c.custom?.[k] ?? ""}</td>)}
                <td className="p-3 text-slate-600">{c.tags.join(", ")}</td>
                {canWrite && <td className="p-3 text-right"><form action={deleteContactAction}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="list" value={id} /><button className="text-sm text-red-700 hover:underline">Remove</button></form></td>}
              </tr>))}</tbody>
          </table>
        </div>)}
      <Pager base={`/contacts/lists/${id}`} page={page} pageSize={PAGE} total={total} params={{ q, tag }} />

      {canWrite && (
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          <form action={addContactAction} className={card}>
            <h2 className="mb-2 font-medium">Add a contact</h2><input type="hidden" name="list" value={id} />
            <label className={label} htmlFor="n">Name</label><input id="n" className={input} name="name" required />
            <label className={`${label} mt-2`} htmlFor="p">Phone (India)</label><input id="p" className={input} name="phone" inputMode="tel" placeholder="98765 43210" required />
            <label className={`${label} mt-2`} htmlFor="t">Tags (comma separated)</label><input id="t" className={input} name="tags" />
            <button className={`${btn} mt-3`}>Add contact</button>
          </form>
          <form action={updateListAction} className={card}>
            <h2 className="mb-2 font-medium">List settings</h2><input type="hidden" name="list" value={id} />
            <label className={label} htmlFor="ln">Name</label><input id="ln" className={input} name="name" defaultValue={list.name} required />
            <label className={`${label} mt-2`} htmlFor="lt">List tags</label><input id="lt" className={input} name="tags" defaultValue={list.tags.join(", ")} />
            <div className="mt-3 flex gap-2"><button className={btn}>Save</button><button formAction={deleteListAction} className={btnDanger}>Delete list</button></div>
          </form>
        </div>)}
    </Shell>
  );
}
