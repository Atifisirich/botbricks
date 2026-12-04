"use server";
import { guarded, requireCtx } from "@/lib/campaigns/action";
import { cancelDeletion, requestDeletion } from "@/lib/compliance/deletion";
import { setRetention } from "@/lib/compliance/retention";

const BACK = "/data-privacy";

export async function setRetentionAction(f: FormData): Promise<never> {
  return guarded(BACK, async () => {
    const { ctx, db } = await requireCtx();
    const v = String(f.get("days") ?? "");
    await setRetention(db, ctx, v === "" ? null : Number(v));
    return { ok: "Retention period saved." };
  });
}

export async function requestDeletionAction(f: FormData): Promise<never> {
  return guarded(BACK, async () => {
    const { ctx, db } = await requireCtx();
    await requestDeletion(db, ctx, { confirmName: String(f.get("confirmName") ?? ""), reason: String(f.get("reason") ?? "") });
    return { ok: "Deletion request logged. A platform administrator will review it and contact you before anything is removed." };
  });
}

export async function cancelDeletionAction(): Promise<never> {
  return guarded(BACK, async () => {
    const { ctx, db } = await requireCtx();
    await cancelDeletion(db, ctx);
    return { ok: "Deletion request cancelled." };
  });
}
