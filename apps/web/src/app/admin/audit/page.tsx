import { requirePlatformAdminSession } from "@/lib/session";
import { pool } from "@/lib/db";
import { queryAudit } from "@/lib/auth/admin";
import { Page, btn, cardCls, inputCls, one, th, type SP } from "@/lib/auth/ui";

export const dynamic = "force-dynamic";

export default async function AuditPage({ searchParams }: { searchParams: SP }) {
  await requirePlatformAdminSession();   // layouts are not re-run on client navigation: every page checks itself
  const sp = await searchParams;
  const rows = await queryAudit(pool, { tenantId: one(sp.tenant), action: one(sp.action), actorId: one(sp.actor), impersonatedOnly: one(sp.imp) === "1" });
  return (
    <Page nav={false} title="Audit log" subtitle="Append-only. Rows with an impersonating admin were made while acting inside a tenant.">
      <form className="mb-4 flex flex-wrap items-end gap-2 text-sm" method="get">
        <input name="tenant" defaultValue={one(sp.tenant)} placeholder="Tenant id" className={`${inputCls} !w-72`} /><input name="actor" defaultValue={one(sp.actor)} placeholder="Actor id" className={`${inputCls} !w-72`} />
        <input name="action" defaultValue={one(sp.action)} placeholder="Action prefix, e.g. admin." className={`${inputCls} !w-48`} />
        <label><input type="checkbox" name="imp" value="1" defaultChecked={one(sp.imp) === "1"} /> Impersonated only</label><button className={btn}>Filter</button></form>
      <div className={`${cardCls} overflow-x-auto`}><table className="w-full text-xs"><thead><tr><th className={th}>When</th><th className={th}>Tenant</th><th className={th}>Actor</th><th className={th}>Impersonating</th><th className={th}>Action</th><th className={th}>Target</th><th className={th}>Details</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r.id} className="border-t align-top"><td className="py-1 pr-2">{new Date(r.created_at).toISOString().replace("T", " ").slice(0, 19)}</td><td className="pr-2">{r.tenant_name ?? ""}</td><td className="pr-2">{r.actor_id?.slice(0, 8)}</td><td className="pr-2">{r.impersonating_admin_id?.slice(0, 8) ?? ""}</td><td className="pr-2">{r.action}</td><td className="pr-2">{r.target_type} {r.target_id?.slice(0, 8)}</td><td className="break-all">{JSON.stringify(r.meta)}</td></tr>)}</tbody></table></div>
    </Page>
  );
}
