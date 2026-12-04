import { FILTER_COLUMN_NAMES } from "@botbricks/dashboards";
import type { Db } from "./store";

/** Pickers for the widget editor: only this tenant's agents, campaigns and data fields. */
export async function loadEditorMeta(db: Db, tenantId: string, agentId?: string | null) {
  const agents = (await db.query("select id, name from agents where tenant_id = $1 and status <> 'archived' order by name", [tenantId])).rows as { id: string; name: string }[];
  const campaigns = (await db.query("select id, name from campaigns where tenant_id = $1 order by created_at desc limit 100", [tenantId])).rows as { id: string; name: string }[];
  const fields = (agentId
    ? (await db.query("select distinct on (key) key, label, type from collect_fields where tenant_id = $1 and agent_id = $2 order by key", [tenantId, agentId])).rows
    : (await db.query("select distinct on (key) key, label, type from collect_fields where tenant_id = $1 order by key", [tenantId])).rows) as { key: string; label: string; type: string }[];
  return { agents, campaigns, fields, columns: FILTER_COLUMN_NAMES };
}
