import { cookies } from "next/headers";
import { stopImpersonationAction } from "@/app/admin/actions";
import { lookAction } from "@/app/studio/actions";
import { IMPERSONATE_COOKIE, getOptionalSession } from "@/lib/session";

const btn = "rounded border border-white/70 px-2 py-0.5 hover:bg-white/10";

/** Rendered by the root layout: a bar on EVERY page while someone on the platform team is inside a business. */
export default async function ImpersonationBanner() {
  if (!(await cookies()).get(IMPERSONATE_COOKIE)) return null;   // cheap exit for everybody else
  const s = await getOptionalSession();
  if (!s?.impersonation) return null;
  return (
    <div role="status" className="sticky top-0 z-50 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-red-700 px-4 py-2 text-sm text-white">
      {s.preview
        ? <span>You are viewing <b>{s.impersonation.tenantName}</b> as they see it. Nothing can be changed here.</span>
        : <span>You are working inside <b>{s.impersonation.tenantName}</b>. Every change is recorded.</span>}
      <form action={lookAction}><input type="hidden" name="on" value={s.preview ? "0" : "1"} /><button className={btn}>{s.preview ? "Back to working" : "See it as they do"}</button></form>
      <form action={stopImpersonationAction}><button className={btn}>Back to admin</button></form>
    </div>
  );
}
