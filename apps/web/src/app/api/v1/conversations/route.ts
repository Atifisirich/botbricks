import { pool } from "@/lib/db";
import { ApiError, dateParam, list, paging, uuidParam, withApi } from "@/lib/api/v1";
import { branchCond } from "@/lib/auth/branch";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const STATUSES = ["queued", "in_progress", "completed", "failed", "no_answer", "busy", "voicemail"];

export const GET = (req: Request) => withApi(req, async (auth, r) => {
  const url = new URL(r.url), p = paging(url);
  const params: unknown[] = [auth.tenantId];
  const where = ["v.tenant_id=$1", branchCond(auth.branchIds, "coalesce(v.branch_id, (select a2.branch_id from agents a2 where a2.id=v.agent_id))", params)];
  const add = (sql: string, v: unknown) => { params.push(v); where.push(sql.replace("?", `$${params.length}`)); };
  const agent = uuidParam(url, "agent_id"); if (agent) add("v.agent_id=?", agent);
  const camp = uuidParam(url, "campaign_id"); if (camp) add("v.campaign_id=?", camp);
  const status = url.searchParams.get("status");
  if (status) { if (!STATUSES.includes(status)) throw new ApiError(400, "invalid_parameter", `status must be one of ${STATUSES.join(", ")}.`); add("v.status=?::conv_status", status); }
  const from = dateParam(url, "from"); if (from) add("v.created_at>=?", from);
  const to = dateParam(url, "to"); if (to) add("v.created_at<?", to);
  params.push(p.limit, p.offset);
  const rows = (await pool.query(`select v.id, v.agent_id, v.campaign_id, v.direction, v.status, v.outcome, v.sentiment, v.summary, v.duration_sec, v.started_at, v.ended_at, v.created_at,
      ct.name as contact_name, ct.phone as contact_phone, (v.recording_path is not null) as has_recording
    from conversations v left join contacts ct on ct.id=v.contact_id where ${where.join(" and ")} order by v.created_at desc, v.id limit $${params.length - 1} offset $${params.length}`, params)).rows;
  return list(rows.map(x => ({
    id: x.id, agent_id: x.agent_id, campaign_id: x.campaign_id, direction: x.direction, status: x.status, outcome: x.outcome, sentiment: x.sentiment === null ? null : Number(x.sentiment),
    summary: x.summary, duration_sec: x.duration_sec, started_at: x.started_at, ended_at: x.ended_at, created_at: x.created_at,
    contact: x.contact_phone ? { name: x.contact_name, phone: x.contact_phone } : null, has_recording: x.has_recording })), p);
});
