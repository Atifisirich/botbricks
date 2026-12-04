import { pool } from "@/lib/db";
import { dateParam, list, paging, uuidParam, withApi } from "@/lib/api/v1";
import { branchCond } from "@/lib/auth/branch";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Extracted result values (the fields the agent collected), one row per call. */
export const GET = (req: Request) => withApi(req, async (auth, r) => {
  const url = new URL(r.url), p = paging(url);
  const params: unknown[] = [auth.tenantId];
  const where = ["e.tenant_id=$1", branchCond(auth.branchIds, "coalesce(v.branch_id, (select a2.branch_id from agents a2 where a2.id=v.agent_id))", params)];
  const add = (sql: string, v: unknown) => { params.push(v); where.push(sql.replace("?", `$${params.length}`)); };
  const agent = uuidParam(url, "agent_id"); if (agent) add("e.agent_id=?", agent);
  const camp = uuidParam(url, "campaign_id"); if (camp) add("v.campaign_id=?", camp);
  const from = dateParam(url, "from"); if (from) add("v.created_at>=?", from);
  const to = dateParam(url, "to"); if (to) add("v.created_at<?", to);
  params.push(p.limit, p.offset);
  const rows = (await pool.query(`select e.conversation_id, e.agent_id, e."values", v.campaign_id, v.outcome, v.status, v.created_at, ct.name as contact_name, ct.phone as contact_phone
    from extracted_results e join conversations v on v.id=e.conversation_id and v.tenant_id=e.tenant_id left join contacts ct on ct.id=v.contact_id
    where ${where.join(" and ")} order by v.created_at desc, e.id limit $${params.length - 1} offset $${params.length}`, params)).rows;
  return list(rows.map(x => ({ conversation_id: x.conversation_id, agent_id: x.agent_id, campaign_id: x.campaign_id, status: x.status, outcome: x.outcome, created_at: x.created_at,
    contact: x.contact_phone ? { name: x.contact_name, phone: x.contact_phone } : null, values: x.values })), p);
});
