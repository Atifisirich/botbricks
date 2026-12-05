"use server";
import { guarded, requireCtx } from "@/lib/campaigns/action";
import { analyzeConversation, callReaderFromEnv } from "@botbricks/jobs";
import { getCallDetail, updateFollowUp } from "@/lib/results/queries";
import { UserError } from "@/lib/campaigns/common";

/** Mark a result actioned / not actioned from the table. Returns to `back` (which keeps filters). */
export async function toggleActionedAction(f: FormData) {
  const back = String(f.get("back") ?? "/results");
  return guarded(back.startsWith("/results/") ? back : "/results", async () => {
    const { ctx, db } = await requireCtx();
    await updateFollowUp(db, ctx, String(f.get("id") ?? ""), { actioned: String(f.get("actioned")) === "true" });
    return { ok: String(f.get("actioned")) === "true" ? "Marked as actioned." : "Marked as not actioned." };
  });
}

export async function saveFollowUpAction(f: FormData) {
  const id = String(f.get("id") ?? "");
  return guarded(`/results/call/${id}`, async () => {
    const { ctx, db } = await requireCtx();
    await updateFollowUp(db, ctx, id, { actioned: f.get("actioned") === "on", assignedTo: String(f.get("assignedTo") ?? "") || null, notes: String(f.get("notes") ?? "") });
    return { ok: "Follow-up saved." };
  });
}

/** Read a finished call's transcript again with AI (fills answers, outcome, summary and next step). */
export async function readCallAgainAction(f: FormData) {
  const id = String(f.get("id") ?? "");
  return guarded(`/results/call/${id}`, async () => {
    const { ctx, db } = await requireCtx();
    if (ctx.role === "viewer") throw new UserError("Your role is read-only.");
    if (!(await getCallDetail(db, ctx.tenantId, id, ctx.branchIds))) throw new UserError("That call was not found.");
    const r = await analyzeConversation(db, callReaderFromEnv(), id, { force: true });
    const msg: Record<string, string> = {
      analyzed: "Done. The answers below were read from the conversation.",
      skipped_no_ai: "AI call reading is not switched on yet, so answers cannot be read automatically.",
      skipped_no_transcript: "The caller did not say anything we could read.",
      skipped_not_connected: "This call did not connect, so there is nothing to read.",
    };
    if (r !== "analyzed") throw new UserError(msg[r] ?? "This call could not be read.");
    return { ok: msg.analyzed };
  });
}
