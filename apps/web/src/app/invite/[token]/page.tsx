import Link from "next/link";
import { acceptInviteAction } from "@/app/auth/actions";
import { pool } from "@/lib/db";
import { previewInvite } from "@/lib/auth/team";
import { AuthCard, Flash, btn, one, type SP } from "@/lib/auth/ui";
import { getOptionalUser } from "@/lib/session";

export const dynamic = "force-dynamic";
const ROLE_LABEL = { tenant_admin: "Admin", agent_manager: "Agent manager", viewer: "Viewer" } as const;

export default async function InvitePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: SP }) {
  const { token } = await params; const sp = await searchParams;
  const inv = await previewInvite(pool, token);
  if (!inv || inv.state !== "open") return <AuthCard title="Invitation not valid" subtitle={inv?.state === "expired" ? "This invitation has expired. Ask your admin to send a new one." : "This invitation link is invalid or was already used."}><Link href="/" className="text-sm text-brand underline">Go to BotBricks</Link></AuthCard>;
  const user = await getOptionalUser();
  const next = encodeURIComponent(`/invite/${token}`);
  return (
    <AuthCard title={`Join ${inv.tenantName}`} subtitle={`You have been invited as ${ROLE_LABEL[inv.role]} (${inv.email}).`}>
      <Flash error={one(sp.error)} ok={one(sp.ok)} />
      {user ? (
        <form action={acceptInviteAction}><input type="hidden" name="token" value={token} /><button className={`${btn} w-full`}>Accept invitation as {user.email}</button></form>
      ) : (
        <div className="space-y-2 text-sm"><p>Sign in or create an account with <b>{inv.email}</b> to accept.</p>
          <div className="flex gap-3"><Link className={btn} href={`/login?next=${next}`}>Sign in</Link><Link className="text-brand underline self-center" href={`/signup?next=${next}`}>Create account</Link></div></div>
      )}
    </AuthCard>
  );
}
