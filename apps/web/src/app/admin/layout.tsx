import type { ReactNode } from "react";
import { requirePlatformAdminSession } from "@/lib/session";

/** Every /admin page (including finance) is super-admin only. Navigation lives in the sidebar's "Platform owner" panel. */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  await requirePlatformAdminSession();
  return (
    <div>
      <div className="flex items-center gap-2 border-b border-slate-200 bg-ink px-4 py-2 text-xs font-semibold uppercase tracking-wider text-[#A1A6FB] sm:px-8">
        <span className="h-1.5 w-1.5 rounded-full bg-[#F97361]" aria-hidden="true" />Platform owner mode<span className="font-normal normal-case tracking-normal text-[#98A0B8]">· every change is written to the audit log</span>
      </div>
      {children}
    </div>
  );
}
