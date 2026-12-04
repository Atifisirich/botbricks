import { Shell, Empty, Pager, btn, btnGhost, card, first, input, label, pageParam, type SearchParams } from "@/lib/campaigns/ui";
import { requireCtx } from "@/lib/campaigns/action";
import { listGlobalDnc, listTenantDnc, maskPhone } from "@/lib/contacts/dnc";
import { allowedBranches, isRestricted } from "@/lib/auth/branch";
import { addDncAction, removeDncAction } from "./actions";

export const dynamic = "force-dynamic";
const day = (d: Date) => new Date(d).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" });

export default async function DncPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const { ctx, db } = await requireCtx();
  const q = first(sp.q), page = pageParam(sp.page), gpage = pageParam(sp.gpage);
  const [mine, global, branches] = await Promise.all([listTenantDnc(db, ctx.tenantId, { q, page, branchIds: ctx.branchIds }), listGlobalDnc(db, { page: gpage }), allowedBranches(db, ctx.tenantId, ctx.branchIds)]);
  const restricted = isRestricted(ctx.branchIds);
  const canWrite = ctx.role !== "viewer";
  return (
    <Shell title="Do not contact" back={{ href: "/contacts", label: "Contacts" }} flash={{ error: first(sp.error), ok: first(sp.ok) }}
      subtitle="Numbers here are skipped in every import and campaign, and are never called. Calls where someone asks not to be called are added automatically.">
      {canWrite && (
        <form action={addDncAction} className={`${card} mb-6`}>
          <h2 className="mb-2 font-medium">Add numbers</h2>
          <label className={label} htmlFor="phones">Phone numbers (one per line, or comma separated)</label>
          <textarea id="phones" name="phones" rows={3} className={input} placeholder={"98765 43210\n+91 91234 56789"} required />
          <label className={`${label} mt-2`} htmlFor="reason">Reason (optional)</label>
          <input id="reason" name="reason" className={input} maxLength={200} />
          {branches.length > 0 && !(restricted && branches.length === 1) && (<>
            <label className={`${label} mt-2`} htmlFor="branchId">Branch</label>
            <select id="branchId" name="branchId" className={input} required={restricted} defaultValue="">
              {restricted ? <option value="" disabled>Choose a branch</option> : <option value="">Whole business (all branches)</option>}
              {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <p className="mt-1 text-xs text-slate-500">The branch only decides who can see the entry. A listed number is never called by any branch.</p>
          </>)}
          <button className={`${btn} mt-3`}>Add to do-not-contact</button>
        </form>)}

      <section aria-labelledby="mine" className="mb-8">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 id="mine" className="text-lg font-medium">Your list</h2>
          <form className="flex gap-2" action="/contacts/dnc"><input className={input} name="q" defaultValue={q} placeholder="Search a number" aria-label="Search your list" /><button className={btnGhost}>Search</button></form>
        </div>
        {mine.rows.length === 0 ? <Empty title="Your list is empty" /> : (
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white"><table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600"><tr><th className="p-3">Phone</th><th className="p-3">Reason</th>{branches.length > 0 && <th className="p-3">Branch</th>}<th className="p-3">Added</th>{canWrite && <th className="p-3" />}</tr></thead>
            <tbody>{mine.rows.map(r => (
              <tr key={r.id} className="border-t border-slate-100"><td className="p-3 whitespace-nowrap">{r.phone}</td><td className="p-3 text-slate-600">{r.reason ?? "—"}</td>{branches.length > 0 && <td className="p-3 text-slate-600">{r.branch_name ?? "All branches"}</td>}<td className="p-3 text-slate-600">{day(r.created_at)}</td>
                {canWrite && <td className="p-3 text-right"><form action={removeDncAction}><input type="hidden" name="id" value={r.id} /><button className="text-red-700 hover:underline">Remove</button></form></td>}</tr>))}</tbody>
          </table></div>)}
        <Pager base="/contacts/dnc" page={page} pageSize={50} total={mine.total} params={{ q }} />
      </section>

      <section aria-labelledby="global">
        <h2 id="global" className="text-lg font-medium">Platform-wide list</h2>
        <p className="mb-2 text-sm text-slate-600">Maintained by BotBricks (for example, regulator or complaint lists). You can see it but not change it. Numbers are partly hidden.</p>
        {global.rows.length === 0 ? <Empty title="Nothing on the platform-wide list" /> : (
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white"><table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600"><tr><th className="p-3">Phone</th><th className="p-3">Reason</th><th className="p-3">Added</th></tr></thead>
            <tbody>{global.rows.map(r => <tr key={r.id} className="border-t border-slate-100"><td className="p-3 whitespace-nowrap">{maskPhone(r.phone)}</td><td className="p-3 text-slate-600">{r.reason ?? "—"}</td><td className="p-3 text-slate-600">{day(r.created_at)}</td></tr>)}</tbody>
          </table></div>)}
        <Pager base="/contacts/dnc" page={gpage} pageSize={50} total={global.total} params={{ q, gpage: undefined }} />
      </section>
    </Shell>
  );
}
