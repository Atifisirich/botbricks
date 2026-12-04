import Link from "next/link";
import type { ReactNode } from "react";
import { requirePlatformAdminSession } from "@/lib/session";

const NAV = [["/admin", "Overview"], ["/admin/tenants", "Tenants"], ["/admin/catalog", "Packs & rates"], ["/admin/providers", "Providers"], ["/admin/categories", "Categories & templates"],
  ["/admin/dnc", "Global DNC"], ["/admin/finance", "Finance"], ["/admin/settings", "Seller details"], ["/admin/audit", "Audit log"]] as const;

/** Every /admin page (including finance) is super-admin only. */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  await requirePlatformAdminSession();
  return (
    <div>
      <nav aria-label="Admin" className="flex flex-wrap gap-x-4 gap-y-1 border-b bg-white px-4 py-2 text-sm">
        <span className="font-semibold text-brand-dark">Super admin</span>
        {NAV.map(([href, label]) => <Link key={href} href={href} className="text-brand underline">{label}</Link>)}
      </nav>
      {children}
    </div>
  );
}
