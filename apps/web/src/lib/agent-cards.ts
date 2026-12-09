import type { Q } from "@/lib/campaigns/common";

export interface AgentCard { id: string; name: string; description: string | null; state: string; badge: string; needsYou: boolean }

/** An agent as the business thinks of it, in plain words. */
export async function listAgentCards(q: Q, tenantId: string, branchIds: string[] = []): Promise<AgentCard[]> {
  const rows = (await q.query(`select a.id, a.name, a.description, a.status::text as status,
      (select r.status from reviews r where r.agent_id=a.id and r.status <> 'replaced' order by r.sent_at desc limit 1) as review
    from agents a where a.tenant_id=$1 and a.status <> 'archived' and (cardinality($2::uuid[]) = 0 or a.branch_id = any($2::uuid[])) order by a.name`, [tenantId, branchIds])).rows;
  return rows.map(r => {
    const [state, badge] = r.review === "waiting" ? ["Needs your approval", "badge-amber"]
      : r.review === "approved" ? ["Approved, being switched on", "badge-green"]
      : r.review === "changes" ? ["Being changed", "badge-amber"]
      : r.status === "active" ? ["Live", "badge-green"] : r.status === "paused" ? ["Paused", "badge-slate"] : ["Being built", "badge-slate"];
    return { id: r.id, name: r.name, description: r.description, state, badge, needsYou: r.review === "waiting" };
  });
}
