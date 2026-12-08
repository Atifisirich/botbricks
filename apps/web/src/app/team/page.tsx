import { pool } from "@/lib/db";
import { getSession } from "@/lib/session";
import { listBranches } from "@/lib/auth/tenancy";
import { listInvites, listMembers, tenantEntitlement } from "@/lib/auth/team";
import { Field, Page, btn, btnDanger, btnGhost, cardCls, inputCls, labelCls, one, th, type SP } from "@/lib/auth/ui";
import { changeMemberAction, inviteAction, removeMemberAction, revokeInviteAction } from "./actions";

export const dynamic = "force-dynamic";
const ROLES = [["tenant_admin", "Admin"], ["agent_manager", "Agent manager"], ["viewer", "Viewer"]] as const;

function BranchBoxes({ branches, selected = [] }: { branches: { id: string; name: string }[]; selected?: string[] }) {
  if (!branches.length) return null;
  return <fieldset className="text-xs"><legend className="text-slate-500">Branches (none = all; admins always see all)</legend>
    <div className="flex flex-wrap gap-x-3">{branches.map(b => <label key={b.id}><input type="checkbox" name="branchIds" value={b.id} defaultChecked={selected.includes(b.id)} /> {b.name}</label>)}</div></fieldset>;
}

export default async function TeamPage({ searchParams }: { searchParams: SP }) {
  const s = await getSession(); const sp = await searchParams;
  const isAdmin = s.role === "tenant_admin";
  const [members, invites, branches, ent] = await Promise.all([listMembers(pool, s.tenantId), isAdmin ? listInvites(pool, s.tenantId) : [], listBranches(pool, s.tenantId), tenantEntitlement(pool, s.tenantId)]);
  const seats = members.length + invites.filter(i => !i.expired).length;
  return (
    <Page title="Team" subtitle={`${seats} of ${ent.maxUsers} users. Pending invitations count too.`} flash={{ error: one(sp.error), ok: one(sp.ok) }}>
      <section className={cardCls}>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th className={th}>Person</th><th className={th}>Role</th>{isAdmin && <th className={th}>Manage</th>}</tr></thead>
          <tbody>{members.map(m => (
            <tr key={m.userId} className="border-t align-top">
              <td className="py-2 pr-3"><div className="font-medium">{m.fullName || m.email || m.userId}</div><div className="text-xs text-slate-500">{m.email}</div></td>
              <td className="py-2 pr-3">{ROLES.find(r => r[0] === m.role)![1]}{m.branchIds.length > 0 && <div className="text-xs text-slate-500">{m.branchIds.length} branch(es)</div>}</td>
              {isAdmin && <td className="py-2">
                <form action={changeMemberAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="userId" value={m.userId} />
                  <select name="role" defaultValue={m.role} className={`${inputCls} !w-auto`}>{ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                  <BranchBoxes branches={branches} selected={m.branchIds} /><button className={btnGhost}>Save</button></form>
                <form action={removeMemberAction} className="mt-1"><input type="hidden" name="userId" value={m.userId} /><button className={btnDanger}>Remove</button></form>
              </td>}
            </tr>))}</tbody></table></div>
      </section>

      {isAdmin && <>
        {seats >= ent.maxUsers ? <p className="mt-6 text-sm text-slate-600">All {ent.maxUsers} places are taken. Remove someone, or cancel a pending invitation, to invite another person.</p> : <section className={`${cardCls} mt-6`}>
          <h2 className="mb-2 text-lg font-medium">Invite someone</h2>
          <form action={inviteAction} className="space-y-3">
            <Field label="Email" name="email" type="email" required />
            <label className="block"><span className={labelCls}>Role</span><select name="role" defaultValue="agent_manager" className={inputCls}>{ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <BranchBoxes branches={branches} />
            <button className={btn}>Send invitation</button>
          </form>
        </section>}
        {invites.length > 0 && <section className={`${cardCls} mt-6`}><h2 className="mb-2 text-lg font-medium">Pending invitations</h2>
          <ul className="divide-y text-sm">{invites.map(i => <li key={i.id} className="flex items-center justify-between py-2"><span>{i.email} <span className="text-slate-500">({ROLES.find(r => r[0] === i.role)![1]}{i.expired ? ", expired" : ""})</span></span>
            <form action={revokeInviteAction}><input type="hidden" name="id" value={i.id} /><button className={btnDanger}>Cancel</button></form></li>)}</ul></section>}
      </>}
    </Page>
  );
}
