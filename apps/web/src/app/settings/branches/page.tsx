import { pool } from "@/lib/db";
import { getSession } from "@/lib/session";
import { listBranches } from "@/lib/auth/tenancy";
import { Field, Page, btn, btnDanger, btnGhost, cardCls, one, type SP } from "@/lib/auth/ui";
import { createBranchAction, deleteBranchAction, updateBranchAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function BranchesPage({ searchParams }: { searchParams: SP }) {
  const s = await getSession(); const sp = await searchParams;
  const branches = await listBranches(pool, s.tenantId);
  const isAdmin = s.role === "tenant_admin";
  return (
    <Page title="Branches" subtitle="Campuses, outlets or clinics. Agents, contacts and campaigns can be tied to a branch, and team members can be limited to specific branches." flash={{ error: one(sp.error), ok: one(sp.ok) }}>
      <section className={cardCls}>
        {branches.length === 0 ? <p className="text-sm text-slate-600">No branches yet. Single-location businesses do not need any.</p> : (
          <ul className="divide-y">{branches.map(b => (
            <li key={b.id} className="py-3">
              {isAdmin ? (
                <div className="flex flex-wrap items-end gap-2">
                  <form action={updateBranchAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="id" value={b.id} />
                    <Field label="Name" name="name" defaultValue={b.name} required /><Field label="City" name="city" defaultValue={b.city} /><button className={btnGhost}>Save</button></form>
                  <form action={deleteBranchAction}><input type="hidden" name="id" value={b.id} /><button className={btnDanger}>Delete</button></form>
                </div>
              ) : <div className="text-sm"><b>{b.name}</b> {b.city && <span className="text-slate-500">{b.city}</span>}</div>}
            </li>))}</ul>)}
      </section>
      {isAdmin && <section className={`${cardCls} mt-6`}><h2 className="mb-2 text-lg font-medium">Add a branch</h2>
        <form action={createBranchAction} className="flex flex-wrap items-end gap-2"><Field label="Name" name="name" required /><Field label="City" name="city" /><button className={btn}>Add branch</button></form></section>}
    </Page>
  );
}
