"use server";
import { guarded, requireCtx } from "@/lib/campaigns/action";
import { updateFollowUp } from "@/lib/results/queries";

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
