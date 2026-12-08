"use server";
import { guarded, requireCtx } from "@/lib/campaigns/action";
import { setCampaignConcurrency, setCampaignStatus, type CampaignAction } from "@/lib/campaigns/service";
import { dialNow } from "@/lib/campaigns/dial";

const DONE: Record<CampaignAction, string> = { start: "Campaign started.", pause: "Campaign paused. No new calls will start; calls already talking will finish.", resume: "Campaign resumed.", stop: "Campaign stopped." };

export async function campaignConcurrencyAction(f: FormData) {
  const id = String(f.get("id") ?? "");
  return guarded(`/campaigns/${id}`, async () => {
    const { ctx, db } = await requireCtx();
    const n = await setCampaignConcurrency(db, ctx, id, Number(f.get("concurrency")));
    // A higher limit on a running campaign takes effect straight away.
    await dialNow(id);
    return { ok: `This campaign now makes up to ${n} call${n === 1 ? "" : "s"} at the same time.` };
  });
}

export async function campaignControlAction(f: FormData) {
  const id = String(f.get("id") ?? ""); const action = String(f.get("action") ?? "") as CampaignAction;
  return guarded(`/campaigns/${id}`, async () => {
    if (!(action in DONE)) throw new Error("bad action");
    const { ctx, db } = await requireCtx();
    await setCampaignStatus(db, ctx, id, action);
    if (action === "start" || action === "resume") {
      const placed = await dialNow(id);
      if (placed > 0) return { ok: `${DONE[action]} Calling ${placed} contact${placed === 1 ? "" : "s"} now.` };
    }
    return { ok: DONE[action] };
  });
}
