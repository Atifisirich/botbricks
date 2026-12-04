import { FILTER_COLUMN_NAMES } from "@botbricks/dashboards";
import type { Db } from "./store";

/** Pickers for the widget editor: only this tenant's agents, campaigns and data fields. */
export async function loadEditorMeta(db: Db, tenantId: string, agentId?: string | null, branchIds?: readonly string[]) {
  // Branch-restricted members only get their branches' agents/campaigns to pick from.
  const r = branchIds && branchIds.length > 0 ? [...branchIds] : null;
  const agents = (await db.query("select id, name from agents where tenant_id = $1 and status <> 'archived' and ($2::uuid[] is null or branch_id = any($2::uuid[])) order by name", [tenantId, r])).rows as { id: string; name: string }[];
  const campaigns = (await db.query("select c.id, c.name from campaigns c join agents a on a.id = c.agent_id where c.tenant_id = $1 and ($2::uuid[] is null or coalesce(c.branch_id, a.branch_id) = any($2::uuid[])) order by c.created_at desc limit 100", [tenantId, r])).rows as { id: string; name: string }[];
  const fields = (agentId
    ? (await db.query("select distinct on (key) key, label, type from collect_fields where tenant_id = $1 and agent_id = $2 order by key", [tenantId, agentId])).rows
    : (await db.query("select distinct on (key) key, label, type from collect_fields where tenant_id = $1 order by key", [tenantId])).rows) as { key: string; label: string; type: string }[];
  return { agents, campaigns, fields, columns: FILTER_COLUMN_NAMES };
}
