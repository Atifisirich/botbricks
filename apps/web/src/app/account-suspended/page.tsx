import { logoutAction, switchTenantAction } from "@/app/auth/actions";
import { AuthCard, btnGhost } from "@/lib/auth/ui";
import { getOptionalSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function SuspendedPage() {
  const s = await getOptionalSession();
  const others = (s?.tenants ?? []).filter(t => t.status !== "suspended" && t.id !== s?.tenantId);
  return (
    <AuthCard title="Account suspended" subtitle={`${s?.tenantName || "This business"} is suspended. Please contact BotBricks support to restore access.`}>
      {others.map(t => <form key={t.id} action={switchTenantAction} className="mb-2"><input type="hidden" name="tenantId" value={t.id} /><button className={`${btnGhost} w-full`}>Switch to {t.name}</button></form>)}
      <form action={logoutAction}><button className={`${btnGhost} w-full`}>Sign out</button></form>
    </AuthCard>
  );
}
