import { resolveRecordingUrl } from "@botbricks/jobs";
import { pool } from "@/lib/db";
import { isUuid } from "@/lib/campaigns/common";
import { ApiError, withApi } from "@/lib/api/v1";
import { branchCond } from "@/lib/auth/branch";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = (req: Request, ctx: { params: Promise<{ id: string }> }) => withApi(req, async (auth) => {
  const { id } = await ctx.params;
  if (!isUuid(id)) throw new ApiError(404, "not_found", "Conversation not found.");
  const params: unknown[] = [id, auth.tenantId];
  const bc = branchCond(auth.branchIds, "coalesce(v.branch_id, (select a2.branch_id from agents a2 where a2.id=v.agent_id))", params);
  const x = (await pool.query(`select v.id, v.agent_id, v.agent_version, v.campaign_id, v.direction, v.status, v.outcome, v.sentiment, v.summary, v.duration_sec, v.started_at, v.ended_at, v.created_at, v.recording_path,
      ct.name as contact_name, ct.phone as contact_phone, t.turns, e."values" as extracted
    from conversations v left join contacts ct on ct.id=v.contact_id left join transcripts t on t.conversation_id=v.id left join extracted_results e on e.conversation_id=v.id
    where v.id=$1 and v.tenant_id=$2 and ${bc}`, params)).rows[0];
  if (!x) throw new ApiError(404, "not_found", "Conversation not found.");
  return Response.json({ data: {
    id: x.id, agent_id: x.agent_id, agent_version: x.agent_version, campaign_id: x.campaign_id, direction: x.direction, status: x.status, outcome: x.outcome,
    sentiment: x.sentiment === null ? null : Number(x.sentiment), summary: x.summary, duration_sec: x.duration_sec, started_at: x.started_at, ended_at: x.ended_at, created_at: x.created_at,
    contact: x.contact_phone ? { name: x.contact_name, phone: x.contact_phone } : null, transcript: x.turns ?? [], extracted: x.extracted ?? {},
    recording_url: await resolveRecordingUrl(x.recording_path, undefined, 300) } });
});
