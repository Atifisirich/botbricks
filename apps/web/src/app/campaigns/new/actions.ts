"use server";
import { guarded, requireCtx } from "@/lib/campaigns/action";
import { createCampaign, setCampaignStatus } from "@/lib/campaigns/service";
import { userMessage } from "@/lib/campaigns/common";
import { dialNow } from "@/lib/campaigns/dial";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const n = (f: FormData, k: string) => Number(s(f, k));

export async function createCampaignAction(f: FormData) {
  return guarded("/campaigns/new", async () => {
    const { ctx, db } = await requireCtx();
    const r = await createCampaign(db, ctx, {
      name: s(f, "name"), agentId: s(f, "agentId"), listId: s(f, "listId"), tag: s(f, "tag") || null, branchId: s(f, "branchId") || null,
      windowStart: n(f, "windowStart"), windowEnd: n(f, "windowEnd"), days: f.getAll("days").map(Number),
      startsOn: s(f, "startsOn") || null, endsOn: s(f, "endsOn") || null,
      maxAttempts: n(f, "maxAttempts"), retryGapMinutes: n(f, "retryGapMinutes"), retryOutcomes: f.getAll("retryOutcomes").map(String), concurrency: n(f, "concurrency"),
    });
    const skipped = r.skippedDnc ? ` ${r.skippedDnc} number${r.skippedDnc === 1 ? " is" : "s are"} on a do-not-contact list and will not be called.` : "";
    if (s(f, "startNow") === "1") {
      try {
        await setCampaignStatus(db, ctx, r.id, "start");
        await dialNow(r.id);
        return { to: `/campaigns/${r.id}`, ok: `Campaign started with ${r.contacts} contacts.${skipped}` };
      } catch (e) {
        // The draft exists; tell the user why it did not start instead of losing their work.
        return { to: `/campaigns/${r.id}`, ok: `Saved as a draft, but it could not be started: ${userMessage(e)}` };
      }
    }
    return { to: `/campaigns/${r.id}`, ok: `Campaign saved as a draft with ${r.contacts} contacts.${skipped}` };
  });
}
