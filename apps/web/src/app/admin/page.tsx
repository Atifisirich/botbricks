import { requirePlatformAdminSession } from "@/lib/session";
import { formatInr } from "@botbricks/core";
import Link from "next/link";
import { pool } from "@/lib/db";
import { Page, cardCls } from "@/lib/auth/ui";

export const dynamic = "force-dynamic";

export default async function AdminHome() {
  await requirePlatformAdminSession();   // layouts are not re-run on client navigation: every page checks itself
  const c = (await pool.query(`select (select count(*) from tenants)::int tenants, (select count(*) from tenants where status='active')::int active,
    (select count(*) from tenants where status='suspended')::int suspended, (select count(*) from memberships)::int members,
    (select coalesce(sum(balance_paise),0) from wallets)::bigint wallets`)).rows[0];
  return (
    <Page nav={false} title="Super admin" subtitle="Platform-wide controls. Every change here is written to the audit log.">
      <div className="grid gap-3 sm:grid-cols-4">{[["Tenants", c.tenants], ["Active", c.active], ["Suspended", c.suspended], ["Wallet float", formatInr(c.wallets)]].map(([k, v]) => <div key={String(k)} className={cardCls}><div className="text-xs text-slate-500">{k}</div><div className="text-lg font-semibold">{v}</div></div>)}</div>
      <ul className="mt-6 list-disc space-y-1 pl-5 text-sm">
        <li><Link className="text-brand underline" href="/admin/tenants">Tenants</Link>: status, wallet adjustments, impersonation</li>
        <li><Link className="text-brand underline" href="/admin/catalog">Packs, add-ons and rate cards</Link></li>
        <li><Link className="text-brand underline" href="/admin/providers">Provider cost and concurrency</Link></li>
        <li><Link className="text-brand underline" href="/admin/categories">Business categories and templates</Link></li>
        <li><Link className="text-brand underline" href="/admin/dnc">Global do-not-contact list</Link></li>
        <li><Link className="text-brand underline" href="/admin/finance">Finance and margins</Link></li>
        <li><Link className="text-brand underline" href="/admin/settings">Seller (invoice) details</Link></li>
        <li><Link className="text-brand underline" href="/admin/audit">Audit log</Link></li>
      </ul>
    </Page>
  );
}
