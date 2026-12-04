"use server";
import { guarded, requireCtx } from "@/lib/campaigns/action";
import { setCampaignStatus, type CampaignAction } from "@/lib/campaigns/service";

const DONE: Record<CampaignAction, string> = { start: "Campaign started.", pause: "Campaign paused. Calls in progress will finish.", resume: "Campaign resumed.", stop: "Campaign stopped." };

export async function campaignControlAction(f: FormData) {
  const id = String(f.get("id") ?? ""); const action = String(f.get("action") ?? "") as CampaignAction;
  return guarded(`/campaigns/${id}`, async () => {
    if (!(action in DONE)) throw new Error("bad action");
    const { ctx, db } = await requireCtx();
    await setCampaignStatus(db, ctx, id, action);
    return { ok: DONE[action] };
  });
}
