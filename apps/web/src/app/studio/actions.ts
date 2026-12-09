"use server";
import { revalidatePath } from "next/cache";
import { pool } from "@/lib/db";
import { IMPERSONATE_COOKIE, requirePlatformAdminSession, requireTeamSession } from "@/lib/session";
import { IMPERSONATE_MAX_AGE, setCookie } from "@/lib/auth/action";
import { writeAudit } from "@/lib/auth/common";
import { guarded, requireBuilder, requireCtx } from "@/lib/campaigns/action";
import { UserError, isUuid } from "@/lib/campaigns/common";
import { addTeammate, createRequest, decideReview, goLive, removeTeammate, sendAgentForReview, sendWorkflowForReview, setRequestStatus } from "@/lib/studio";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
/** Only the places these forms live on. */
const back = (f: FormData) => { const v = str(f, "back"); return /^\/(studio|agents|workflows)(\/[0-9a-f-]{36}|\/request)?$/.test(v) ? v : "/"; };
const decision = (f: FormData) => (str(f, "decision") === "approved" ? "approved" as const : "changes" as const);

/* ---------- the business ---------- */
export async function requestAction(f: FormData) {
  await guarded("/agents/request", async () => {
    const { ctx, db } = await requireCtx();
    await createRequest(db, ctx, { kind: str(f, "kind"), goal: str(f, "goal"), phone: str(f, "phone") });
    revalidatePath("/");
    return { ok: "Sent. Our team will build it and ask you to approve it." };
  });
}
export async function decideAction(f: FormData) {
  await guarded(back(f), async () => {
    const { ctx, db } = await requireCtx();
    if (ctx.team) throw new UserError("To record the business's answer, use the team's approval box.");
    const r = await decideReview(db, ctx, str(f, "reviewId"), decision(f), str(f, "note"), false);
    revalidatePath("/"); revalidatePath(back(f));
    return { ok: r.status === "approved" ? "Approved. Our team will switch it on." : "Sent. Our team will make the changes and send it to you again." };
  });
}

/* ---------- the team ---------- */
export async function sendAgentAction(f: FormData) {
  await guarded(back(f), async () => {
    const { ctx, db } = await requireBuilder();
    await sendAgentForReview(db, ctx, str(f, "agentId"), str(f, "note"));
    revalidatePath(back(f));
    return { ok: "Sent to the business for approval." };
  });
}
export async function sendWorkflowAction(f: FormData) {
  await guarded(back(f), async () => {
    const { ctx, db } = await requireBuilder();
    await sendWorkflowForReview(db, ctx, str(f, "workflowId"), str(f, "note"));
    revalidatePath(back(f));
    return { ok: "Sent to the business for approval." };
  });
}
export async function recordApprovalAction(f: FormData) {
  await guarded(back(f), async () => {
    const { ctx, db } = await requireBuilder();
    await decideReview(db, ctx, str(f, "reviewId"), decision(f), str(f, "note"), true);
    revalidatePath(back(f));
    return { ok: "Recorded." };
  });
}
export async function goLiveAction(f: FormData) {
  await guarded(back(f), async () => {
    const { ctx, db } = await requireBuilder();
    let version: number;
    try { version = await goLive(db, ctx, str(f, "agentId")); }
    catch (e) { if (e instanceof Error && e.name === "AppError") throw new UserError(e.message); throw e; }
    revalidatePath(back(f)); revalidatePath("/agents");
    return { ok: `Version ${version} is live. The business can start calling with it.` };
  });
}
export async function requestStatusAction(f: FormData) {
  await guarded("/studio", async () => {
    const s = await requireTeamSession();
    await setRequestStatus(pool, s.userId, str(f, "id"), str(f, "status"));
    return { ok: "Updated." };
  });
}
/** Open a business to build for it. Every change made there is written to the audit log. */
export async function workForAction(f: FormData) {
  const to = str(f, "to");
  await guarded("/studio", async () => {
    const s = await requireTeamSession();
    const id = str(f, "tenantId");
    const t = isUuid(id) ? (await pool.query("select name from tenants where id=$1", [id])).rows[0] : null;
    if (!t) throw new UserError("That business was not found.");
    await writeAudit(pool, { userId: s.userId, tenantId: id, impersonatingAdminId: s.userId }, "impersonation.start", "tenant", id, { name: t.name });
    await setCookie(IMPERSONATE_COOKIE, id, IMPERSONATE_MAX_AGE);
    return { to: /^\/(agents|workflows|dashboards)(\/[0-9a-f-]{36})?$/.test(to) ? to : "/agents" };
  });
}

/* ---------- the owner ---------- */
export async function addTeammateAction(f: FormData) {
  await guarded("/studio", async () => {
    const s = await requirePlatformAdminSession();
    await addTeammate(pool, s.userId, str(f, "email"));
    return { ok: "Added. They sign up or sign in with that email and will see the Studio." };
  });
}
export async function removeTeammateAction(f: FormData) {
  await guarded("/studio", async () => {
    const s = await requirePlatformAdminSession();
    await removeTeammate(pool, s.userId, str(f, "email"));
    return { ok: "Removed." };
  });
}
