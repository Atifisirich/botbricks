"use server";
import { guarded, requireCtx } from "@/lib/campaigns/action";
import { updateFollowUp } from "@/lib/results/queries";
import { correctResult, readFilter, setMark } from "@/lib/dashboards/buckets";
import { callAgain } from "@/lib/campaigns/recall";
import { dialNow } from "@/lib/campaigns/dial";

/** Tick a person off (or back on) from the list, keeping the filters in `back`. */
export async function followUpAction(f: FormData) {
  const back = String(f.get("back") ?? "");
  const done = String(f.get("actioned")) === "true";
  return guarded(back.startsWith("/campaigns/") ? back : "/campaigns", async () => {
    const { ctx, db } = await requireCtx();
    await updateFollowUp(db, ctx, String(f.get("id") ?? ""), { actioned: done });
  });
}

/** Put a staff tick on a person, or take it off. */
export async function markAction(f: FormData) {
  const back = String(f.get("back") ?? "");
  return guarded(back.startsWith("/campaigns/") ? back : "/campaigns", async () => {
    const { ctx, db } = await requireCtx();
    await setMark(db, ctx, String(f.get("cc") ?? ""), String(f.get("mark") ?? ""), String(f.get("on")) === "true");
  });
}

/** Call a no-answer list once more. `scope=ticked` calls only the ticked people. */
export async function callAgainAction(f: FormData) {
  const id = String(f.get("campaign") ?? ""), back = String(f.get("back") ?? "");
  return guarded(back.startsWith("/campaigns/") ? back : "/campaigns", async () => {
    const { ctx, db } = await requireCtx();
    const filter = readFilter(Object.fromEntries(new URLSearchParams(String(f.get("query") ?? ""))));
    const n = await callAgain(db, ctx, id, { filter, ids: String(f.get("scope")) === "ticked" ? f.getAll("cc").map(String) : undefined });
    const placed = await dialNow(id);
    return { ok: `${n} ${n === 1 ? "person" : "people"} will be called again${placed ? `. Calling ${placed} now` : ""}. Their list updates as each call finishes.` };
  });
}

export async function correctResultAction(f: FormData) {
  const back = String(f.get("back") ?? "");
  return guarded(back.startsWith("/campaigns/") ? back : "/campaigns", async () => {
    const { ctx, db } = await requireCtx();
    await correctResult(db, ctx, String(f.get("id") ?? ""), String(f.get("outcome") ?? ""));
    return { ok: "Result changed." };
  });
}
