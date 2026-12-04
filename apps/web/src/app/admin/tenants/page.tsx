import { requirePlatformAdminSession } from "@/lib/session";
import Link from "next/link";
import { pool } from "@/lib/db";
import { listTenants } from "@/lib/auth/admin";
import { Page, btn, cardCls, inputCls, one, th, type SP } from "@/lib/auth/ui";

export const dynamic = "force-dynamic";
const inr = (p: number) => `Rs ${(p / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;

export default async function TenantsPage({ searchParams }: { searchParams: SP }) {
  await requirePlatformAdminSession();   // layouts are not re-run on client navigation: every page checks itself
  const sp = await searchParams;
  const rows = await listTenants(pool, { search: one(sp.q), status: one(sp.status) });
  return (
    <Page nav={false} title="Tenants" flash={{ error: one(sp.error), ok: one(sp.ok) }}>
      <form className="mb-4 flex flex-wrap items-end gap-2 text-sm" method="get">
        <input name="q" defaultValue={one(sp.q)} placeholder="Search name" className={`${inputCls} !w-60`} />
        <select name="status" defaultValue={one(sp.status)} className={`${inputCls} !w-40`}><option value="">Any status</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="expired">Expired</option></select>
        <button className={btn}>Filter</button>
      </form>
      <div className={`${cardCls} overflow-x-auto`}><table className="w-full text-sm"><thead><tr><th className={th}>Business</th><th className={th}>Category</th><th className={th}>Status</th><th className={th}>Packs</th><th className={th}>Users</th><th className={`${th} text-right`}>Wallet</th></tr></thead>
        <tbody>{rows.map(t => <tr key={t.id} className="border-t"><td className="py-2 pr-3"><Link className="text-brand underline" href={`/admin/tenants/${t.id}`}>{t.name}</Link></td><td className="pr-3">{t.category ?? ""}</td>
          <td className="pr-3">{t.status}</td><td className="pr-3">{t.packs ?? "none"}</td><td className="pr-3">{t.members}</td><td className={`text-right ${t.balance_paise < 0 ? "text-red-700" : ""}`}>{inr(t.balance_paise)}</td></tr>)}
          {rows.length === 0 && <tr><td colSpan={6} className="py-3 text-slate-500">No tenants match.</td></tr>}</tbody></table></div>
    </Page>
  );
}
