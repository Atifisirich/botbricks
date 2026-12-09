import { cookies } from "next/headers";
import { stopImpersonationAction } from "@/app/admin/actions";
import { IMPERSONATE_COOKIE, getOptionalSession } from "@/lib/session";

/** Rendered by the root layout: a red bar on EVERY page while someone on the platform team is working inside a business. */
export default async function ImpersonationBanner() {
  if (!(await cookies()).get(IMPERSONATE_COOKIE)) return null;   // cheap exit for everybody else
  const s = await getOptionalSession();
  if (!s?.impersonation) return null;
  return (
    <div role="alert" className="sticky top-0 z-50 flex flex-wrap items-center justify-center gap-3 bg-red-700 px-4 py-2 text-sm text-white">
      <span>Working inside <b>{s.impersonation.tenantName}</b>. Every change you make is recorded in the audit log.</span>
      <form action={stopImpersonationAction}><button className="rounded border border-white/70 px-2 py-0.5 hover:bg-red-800">Leave this business</button></form>
    </div>
  );
}
