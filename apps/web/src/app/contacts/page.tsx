import Link from "next/link";
import { Shell, Empty, btn, btnGhost, first, type SearchParams } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { listsWithCounts } from "@/lib/contacts/lists";

export const dynamic = "force-dynamic";

export default async function ContactsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  const lists = await listsWithCounts(db, ctx.tenantId, ctx.branchIds);
  const canWrite = ctx.role !== "viewer";
  return (
    <Shell title="Contacts" subtitle="Lists you can call. Numbers on a do-not-contact list are never dialled." flash={{ error: first(sp.error), ok: first(sp.ok) }}
      actions={<>
        <Link href="/contacts/dnc" className={btnGhost}>Do-not-contact list</Link>
        {canWrite && <Link href="/contacts/import" className={btn}>Import contacts</Link>}
      </>}>
      {lists.length === 0 ? (
        <Empty title="No contact lists yet">Import a CSV or Excel file with a name and phone number for each person.{canWrite && <> <Link href="/contacts/import" className="text-brand underline">Import contacts</Link></>}</Empty>
      ) : (
        <>
          {/* table on larger screens, cards on phones */}
          <div className="hidden overflow-x-auto rounded-lg border border-slate-200 bg-white sm:block">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-600"><tr><th className="p-3">List</th><th className="p-3">Contacts</th><th className="p-3">Tags</th><th className="p-3">Created</th></tr></thead>
              <tbody>{lists.map(l => (
                <tr key={l.id} className="border-t border-slate-100">
                  <td className="p-3"><Link className="font-medium text-brand" href={`/contacts/lists/${l.id}`}>{l.name}</Link></td>
                  <td className="p-3">{l.contacts.toLocaleString("en-IN")}</td>
                  <td className="p-3 text-slate-600">{l.tags.join(", ") || "—"}</td>
                  <td className="p-3 text-slate-600">{new Date(l.created_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}</td>
                </tr>))}</tbody>
            </table>
          </div>
          <ul className="space-y-2 sm:hidden">{lists.map(l => (
            <li key={l.id} className="rounded-lg border border-slate-200 bg-white p-3">
              <Link className="font-medium text-brand" href={`/contacts/lists/${l.id}`}>{l.name}</Link>
              <div className="text-sm text-slate-600">{l.contacts.toLocaleString("en-IN")} contacts{l.tags.length ? ` · ${l.tags.join(", ")}` : ""}</div>
            </li>))}</ul>
        </>
      )}
    </Shell>
  );
}
