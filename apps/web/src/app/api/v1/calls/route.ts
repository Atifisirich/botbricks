import { z } from "zod";
import { dispatchTick, voiceProviderFromEnv } from "@botbricks/jobs";
import { pool } from "@/lib/db";
import { isUuid } from "@/lib/campaigns/common";
import { createOnDemandCall } from "@/lib/campaigns/service";
import { ApiError, withApi } from "@/lib/api/v1";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({ agent_id: z.string().refine(isUuid, "agent_id must be a UUID"), phone: z.string().min(5).max(20), name: z.string().max(200).optional(),
  branch_id: z.string().refine(isUuid, "branch_id must be a UUID").optional() });

/**
 * Place one on-demand call. It is a one-contact campaign, so the calling window, DNC, wallet floor and billing rules are exactly the
 * campaign path's. After queuing we run one dispatch tick so an in-window call starts now instead of waiting for the next cron.
 */
export const POST = (req: Request) => withApi(req, async (auth, r) => {
  let body: unknown; try { body = await r.json(); } catch { throw new ApiError(400, "invalid_json", "Send a JSON body."); }
  const p = Body.safeParse(body);
  if (!p.success) throw new ApiError(400, "invalid_request", p.error.issues[0]?.message ?? "Invalid request.");
  const out = await createOnDemandCall(pool, { tenantId: auth.tenantId, userId: auth.keyId, role: "agent_manager", branchIds: auth.branchIds, liveOnly: true },
    { agentId: p.data.agent_id, name: p.data.name ?? "", phone: p.data.phone, branchId: p.data.branch_id ?? null });
  if (out.startsNow) {
    try { await dispatchTick(pool, voiceProviderFromEnv(), { globalLimit: Number(process.env.GLOBAL_CALL_LIMIT || "20"), campaignId: out.campaignId }); }
    catch (e) { console.error("on-demand dispatch failed; the cron tick will retry", e); }
  }
  const conv = (await pool.query("select id, status from conversations where campaign_id=$1 and tenant_id=$2 order by created_at desc limit 1", [out.campaignId, auth.tenantId])).rows[0];
  return Response.json({ data: { campaign_id: out.campaignId, conversation_id: conv?.id ?? null, status: conv ? conv.status : "scheduled" } }, { status: 202 });
});
