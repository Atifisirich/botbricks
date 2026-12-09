"use server";
import { revalidatePath } from "next/cache";
import { pool } from "@/lib/db";
import { IMPERSONATE_COOKIE, PREVIEW_COOKIE, getSession, requirePlatformAdminSession, requireTeamSession } from "@/lib/session";
import { IMPERSONATE_MAX_AGE, clearCookie, setCookie } from "@/lib/auth/action";
import { writeAudit } from "@/lib/auth/common";
import { guarded, requireBuilder, requireCtx } from "@/lib/campaigns/action";
import { UserError, audit, isUuid } from "@/lib/campaigns/common";
import { createAgent } from "@/lib/agents/store";
import { addTeammate, createRequest, decideReview, goLive, removeTeammate, sendAgentForReview, sendWorkflowForReview, setRequestStatus, stopTesting, useVersion, TEAM_ONLY } from "@/lib/studio";
import { addTestNumber, removeTestNumber, setTestLimit, startClientTest } from "@/lib/testing";
import { copyAgent, getRequest } from "@/lib/owner";
import { tellBusiness, tellOwner } from "@/lib/notify";
import { dialNow } from "@/lib/campaigns/dial";
import { extractDocumentText } from "@/lib/agents/extract";
import { publishDesign, saveDesign } from "@/lib/dashboards/design";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
/** Only the places these forms live on. */
const back = (f: FormData) => { const v = str(f, "back"); return /^\/(studio|agents|workflows)(\/[0-9a-f-]{36}|\/request)?(\?tab=[a-z]+)?$/.test(v) ? v : "/"; };
const decision = (f: FormData) => (str(f, "decision") === "approved" ? "approved" as const : "changes" as const);
const agentPath = (f: FormData) => { const id = str(f, "agentId"); return isUuid(id) ? `/agents/${id}` : "/agents"; };
/** Engine errors written for people ("AppError") are shown as they are. */
async function plain<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) { if (e instanceof Error && e.name === "AppError") throw new UserError(e.message); throw e; }
}
/** Owner-only changes: a teammate gets a clear refusal rather than a redirect. */
async function owner() {
  const c = await requireBuilder();
  if (!(await getSession()).isPlatformAdmin) throw new UserError("Only the platform owner can do this.");
  return c;
}

/* ---------- the business ---------- */
export async function requestAction(f: FormData) {
  await guarded("/agents/request", async () => {
    const { ctx, db } = await requireCtx();
    let script = str(f, "script");
    const file = f.get("file");
    if (file instanceof File && file.size > 0) {
      if (file.size > 4 * 1024 * 1024) throw new UserError("That file is too large. The limit is 4 MB.");
      script = [script, await plain(async () => extractDocumentText(new Uint8Array(await file.arrayBuffer()), file.name))].filter(Boolean).join("\n\n");
    }
    const kind = str(f, "kind");
    await createRequest(db, ctx, { kind, goal: str(f, "goal"), phone: str(f, "phone"), script, details: str(f, "details"), wants: str(f, "wants") });
    await tellOwner(ctx.tenantId, "new request", [str(f, "goal").slice(0, 500)]);
    revalidatePath("/");
    return { ok: "Sent. Our team will build it and give it to you to test." };
  });
}
export async function decideAction(f: FormData) {
  await guarded(back(f), async () => {
    const { ctx, db } = await requireCtx();
    if (ctx.team) throw new UserError("To record the business's answer, use the team's box.");
    const r = await decideReview(db, ctx, str(f, "reviewId"), decision(f), str(f, "note"), false);
    await tellOwner(ctx.tenantId, r.status === "approved" ? "said okay, ready to go live" : "asked for changes", r.customerNote ? [r.customerNote] : []);
    revalidatePath("/"); revalidatePath(back(f));
    return { ok: r.status === "approved" ? "Thank you. We will make it live." : "Sent. We will make the changes, and you can test again." };
  });
}
export async function testNumberAction(f: FormData) {
  await guarded(back(f), async () => {
    const { ctx, db } = await requireCtx();
    if (str(f, "remove")) await removeTestNumber(db, ctx, str(f, "remove"));
    else await addTestNumber(db, ctx, str(f, "name"), str(f, "phone"));
    revalidatePath(back(f).split("?")[0]!);
    return { ok: str(f, "remove") ? "Number removed." : "Test number saved." };
  });
}
export async function clientTestAction(f: FormData) {
  await guarded(agentPath(f), async () => {
    const { ctx, db } = await requireCtx();
    const r = await startClientTest(db, ctx, str(f, "agentId"), str(f, "phone"));
    const placed = r.startsNow && (await dialNow(r.campaignId, {})) > 0;
    revalidatePath(agentPath(f));
    return { ok: placed ? "Calling now. The phone should ring in a few seconds. The call appears below when it ends."
      : r.startsNow ? "The call is queued and will start shortly." : "Calls are made between 9 AM and 9 PM. This one will start at the next opening." };
  });
}

/* ---------- the team ---------- */
export async function sendAgentAction(f: FormData) {
  await guarded(back(f), async () => {
    const { ctx, db } = await requireBuilder();
    await sendAgentForReview(db, ctx, str(f, "agentId"), str(f, "note"));
    await tellBusiness(ctx.tenantId, "Your calling agent is ready to test", ["Try it on your test numbers, then tell us if it is okay or what to change.", str(f, "note")], agentPath(f));
    revalidatePath(back(f).split("?")[0]!);
    return { ok: "It is now with the business in test mode." };
  });
}
export async function stopTestingAction(f: FormData) {
  await guarded(back(f), async () => {
    const { ctx, db } = await requireBuilder();
    await stopTesting(db, ctx, str(f, "agentId"));
    revalidatePath(back(f).split("?")[0]!);
    return { ok: "Taken back from test mode." };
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
    revalidatePath(back(f).split("?")[0]!);
    return { ok: "Recorded." };
  });
}
export async function goLiveAction(f: FormData) {
  await guarded(back(f), async () => {
    const { ctx, db } = await owner();
    const version = await plain(() => goLive(db, ctx, str(f, "agentId")));
    await tellBusiness(ctx.tenantId, "Your calling agent is live", ["You can start calling your contacts with it now."], agentPath(f));
    revalidatePath(back(f).split("?")[0]!); revalidatePath("/agents");
    return { ok: `Version ${version} is live, with its dashboard. The business can call with it.` };
  });
}
export async function useVersionAction(f: FormData) {
  await guarded(back(f), async () => {
    const { ctx, db } = await owner();
    const version = Number(str(f, "version"));
    await plain(() => useVersion(db, ctx, str(f, "agentId"), version));
    revalidatePath(back(f).split("?")[0]!);
    return { ok: `Real calls now use version ${version}.` };
  });
}
export async function testLimitAction(f: FormData) {
  await guarded(back(f), async () => {
    const { ctx, db } = await owner();
    await setTestLimit(db, ctx, str(f, "agentId"), Number(str(f, "limit")));
    revalidatePath(back(f).split("?")[0]!);
    return { ok: "Test call limit saved." };
  });
}
export async function saveDashboardAction(f: FormData) {
  const to = `${agentPath(f)}?tab=dashboard`;
  await guarded(to, async () => {
    const { ctx, db } = await requireBuilder();
    await saveDesign(db, ctx, str(f, "agentId"), str(f, "board"));
    revalidatePath(agentPath(f));
    return { ok: "Dashboard saved. Open the test dashboard to see it." };
  });
}
export async function publishDashboardAction(f: FormData) {
  const to = `${agentPath(f)}?tab=dashboard`;
  await guarded(to, async () => {
    const { ctx, db } = await owner();
    await publishDesign(db, ctx, str(f, "agentId"));
    revalidatePath(agentPath(f));
    return { ok: "The live dashboard now follows this design." };
  });
}
export async function copyAgentAction(f: FormData) {
  await guarded(back(f), async () => {
    const { ctx, db } = await requireBuilder();
    const to = str(f, "toTenant");
    const id = await copyAgent(db, ctx.userId, ctx.tenantId, str(f, "agentId"), to);
    await enter(to, ctx.userId);
    return { to: `/agents/${id}`, ok: "Copied. Read the script through: it may still mention things from the other business." };
  });
}
export async function requestStatusAction(f: FormData) {
  await guarded(back(f) === "/" ? "/studio" : back(f), async () => {
    const s = await requireTeamSession();
    await setRequestStatus(pool, s.userId, str(f, "id"), str(f, "status"));
    revalidatePath("/studio");
    return { ok: "Updated." };
  });
}

/** Step inside a business. Every change made there is written to the audit log. */
async function enter(tenantId: string, userId: string, preview = false) {
  const t = isUuid(tenantId) ? (await pool.query("select name from tenants where id=$1", [tenantId])).rows[0] : null;
  if (!t) throw new UserError("That business was not found.");
  await writeAudit(pool, { userId, tenantId, impersonatingAdminId: userId }, "impersonation.start", "tenant", tenantId, { name: t.name, preview });
  await setCookie(IMPERSONATE_COOKIE, tenantId, IMPERSONATE_MAX_AGE);
  if (preview) await setCookie(PREVIEW_COOKIE, "1", IMPERSONATE_MAX_AGE); else await clearCookie(PREVIEW_COOKIE);
}
const INSIDE = /^\/($|(agents|workflows|dashboards)(\/[0-9a-f-]{36}(\?tab=[a-z]+)?)?$|contacts$|campaigns$|results$)/;
export async function workForAction(f: FormData) {
  const to = str(f, "to");
  await guarded("/studio", async () => {
    const s = await requireTeamSession();
    const preview = str(f, "preview") === "1";
    await enter(str(f, "tenantId"), s.userId, preview);
    return { to: INSIDE.test(to) ? to : preview ? "/" : "/agents" };
  });
}
/** Switch between working inside a business and seeing it as they do. */
export async function lookAction(f: FormData) {
  // In preview the session has no team rights, so this only checks that the person really is inside a business.
  await guarded("/", async () => {
    const s = await getSession();
    if (!s.impersonation) throw new UserError(TEAM_ONLY);
    if (str(f, "on") === "1") await setCookie(PREVIEW_COOKIE, "1", IMPERSONATE_MAX_AGE); else await clearCookie(PREVIEW_COOKIE);
    return { to: "/" };
  });
}

/** Start building: a new agent for a business, from its request if there is one. */
export async function newAgentAction(f: FormData) {
  await guarded("/studio/agents/new", async () => {
    const s = await requireTeamSession();
    const request = str(f, "requestId") ? await getRequest(pool, str(f, "requestId")) : null;
    if (str(f, "requestId") && !request) throw new UserError("That request was not found.");
    if (request?.agentId) {
      await enter(request.tenantId, s.userId);
      return { to: `/agents/${request.agentId}` };
    }
    const tenantId = request?.tenantId ?? str(f, "tenantId");
    await enter(tenantId, s.userId);
    const ctx = { tenantId, userId: s.userId, role: "tenant_admin" as const };
    const id = await plain(() => createAgent(ctx, { name: str(f, "name") || undefined }));
    if (request) {
      await pool.query("update build_requests set agent_id=$2, status='building', updated_at=now() where id=$1", [request.id, id]);
      await pool.query("update agents set description=$2 where id=$1", [id, request.goal.slice(0, 1000)]);
      await audit(pool, ctx, "request.build", "build_request", request.id, { agentId: id });
    }
    return { to: `/agents/${id}?ai=1` };
  });
}

/* ---------- the owner ---------- */
export async function addTeammateAction(f: FormData) {
  await guarded("/studio/settings", async () => {
    const s = await requirePlatformAdminSession();
    await addTeammate(pool, s.userId, str(f, "email"));
    return { ok: "Added. They sign up or sign in with that email and will see the admin platform." };
  });
}
export async function removeTeammateAction(f: FormData) {
  await guarded("/studio/settings", async () => {
    const s = await requirePlatformAdminSession();
    await removeTeammate(pool, s.userId, str(f, "email"));
    return { ok: "Removed." };
  });
}
