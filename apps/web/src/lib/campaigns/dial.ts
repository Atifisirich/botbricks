import { dispatchTick, failStaleConversations, voiceProviderFromEnv } from "@botbricks/jobs";
import { pool } from "@/lib/db";

/**
 * Dial a campaign's next contacts right now instead of waiting for the scheduler (which runs only daily on Vercel Hobby).
 * Same dispatcher and checks as the scheduler (calling window, DNC, wallet, concurrency), scoped to one campaign.
 * Called when a campaign starts or resumes, for on-demand calls, and after each call ends so the next contact is dialled.
 * Never throws: the scheduler remains the safety net. Returns how many calls were placed.
 */
export async function dialNow(campaignId: string, opts: { anyHour?: boolean } = {}): Promise<number> {
  try {
    // The scheduler may run only once a day, so clear calls that never reported back here too; they would hold a call slot.
    await failStaleConversations(pool).catch(e => console.error(JSON.stringify({ msg: "closing stale calls failed", error: (e as Error).message })));
    const r = await dispatchTick(pool, voiceProviderFromEnv(), { globalLimit: Number(process.env.GLOBAL_CALL_LIMIT || "20"), campaignId, anyHour: opts.anyHour });
    return r.placed;
  } catch (e) {
    console.error(JSON.stringify({ msg: "dial-now failed; the scheduler will retry", campaignId, error: (e as Error).message }));
    return 0;
  }
}
