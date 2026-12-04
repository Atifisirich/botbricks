"use server";
import { revalidatePath } from "next/cache";
import { pool } from "@/lib/db";
import { assertAdmin } from "@/lib/auth/common";
import { guarded, str } from "@/lib/auth/action";
import { inviteLink, sendEmail } from "@/lib/auth/mail";
import { changeMember, inviteMember, removeMember, revokeInvite } from "@/lib/auth/team";
import { getSession, requireWrite } from "@/lib/session";

async function adminCtx() {
  const s = await getSession(); requireWrite(s); assertAdmin(s.role);
  return { s, actor: { userId: s.userId, tenantId: s.tenantId, impersonatingAdminId: s.impersonation?.adminId ?? null } };
}
const done = (ok: string) => { revalidatePath("/team"); return { ok }; };

export async function inviteAction(f: FormData) {
  return guarded("/team", async () => {
    const { s, actor } = await adminCtx();
    const inv = await inviteMember(pool, actor, { email: str(f, "email"), role: str(f, "role"), branchIds: f.getAll("branchIds").map(String) });
    const link = inviteLink(inv.token);
    const sent = await sendEmail(inv.email, `You are invited to ${s.tenantName} on BotBricks`, `${s.tenantName} has invited you to BotBricks.\n\nAccept here (valid 7 days):\n${link}\n`);
    return done(sent ? `Invitation emailed to ${inv.email}.` : `Invitation created for ${inv.email}. Email is not configured, so share this link with them: ${link}`);
  });
}
export async function revokeInviteAction(f: FormData) { return guarded("/team", async () => { const { actor } = await adminCtx(); await revokeInvite(pool, actor, str(f, "id")); return done("Invitation cancelled."); }); }
export async function changeMemberAction(f: FormData) {
  return guarded("/team", async () => { const { actor } = await adminCtx(); await changeMember(pool, actor, str(f, "userId"), { role: str(f, "role"), branchIds: f.getAll("branchIds").map(String) }); return done("Member updated."); });
}
export async function removeMemberAction(f: FormData) { return guarded("/team", async () => { const { actor } = await adminCtx(); await removeMember(pool, actor, str(f, "userId")); return done("Member removed."); }); }
