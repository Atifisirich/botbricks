import { logoutAction, switchTenantAction } from "@/app/auth/actions";
import type { Session } from "@/lib/session";

/** Drop-in for the app shell: business switcher (only when the user has several), "add business" and sign out. Pass the session from getSession(). */
export default function TenantSwitcher({ session, next = "/" }: { session: Session; next?: string }) {
  return (
    <div className="flex items-center gap-3 text-sm">
      {session.tenants.length > 1 ? (
        <form action={switchTenantAction} className="flex items-center gap-1"><input type="hidden" name="next" value={next} />
          <select name="tenantId" defaultValue={session.tenantId} className="rounded border border-slate-300 px-2 py-1" aria-label="Switch business">
            {session.tenants.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          <button className="rounded border border-slate-300 px-2 py-1">Switch</button></form>
      ) : <span className="font-medium">{session.tenantName}</span>}
      <a href="/onboarding" className="text-brand underline">Add business</a>
      {session.isPlatformAdmin && <a href="/admin" className="text-brand underline">Admin</a>}
      <form action={logoutAction}><button className="text-slate-600 underline">Sign out</button></form>
    </div>
  );
}
