"use server";
import { guarded, requireCtx } from "@/lib/campaigns/action";
import { updateFollowUp } from "@/lib/results/queries";

/** Tick a person off (or back on) from the list, keeping the filters in `back`. */
export async function followUpAction(f: FormData) {
  const back = String(f.get("back") ?? "");
  const done = String(f.get("actioned")) === "true";
  return guarded(back.startsWith("/campaigns/") ? back : "/campaigns", async () => {
    const { ctx, db } = await requireCtx();
    await updateFollowUp(db, ctx, String(f.get("id") ?? ""), { actioned: done });
  });
}
