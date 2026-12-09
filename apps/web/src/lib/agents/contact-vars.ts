import { pool } from "../db";
import { branchCond, type BranchIds } from "../auth/branch";
import { columnVarsIn } from "./constants";

export interface ContactVars {
  /** Column keys found in the business's contact lists, usable as {{key}}. */
  columns: string[];
  /** A recent contact used to preview what the agent will say. */
  sample: { name: string; custom: Record<string, string> } | null;
}

export interface MissingDetail { key: string; missing: number }
/**
 * Details the agent's script uses that people in the list do not have. The caller has already checked the list is visible.
 */
export async function missingDetails(tenantId: string, agentId: string, listId: string, tag?: string | null, db: Pick<typeof pool, "query"> = pool): Promise<MissingDetail[]> {
  const uuid = /^[0-9a-f-]{36}$/i;
  if (!uuid.test(agentId) || !uuid.test(listId)) return [];
  const c = (await db.query(`select v.config from agents a join agent_versions v on v.agent_id=a.id and v.version=coalesce(a.live_version, a.current_version) where a.id=$1 and a.tenant_id=$2`, [agentId, tenantId])).rows[0]?.config;
  if (!c) return [];
  const keys = columnVarsIn(...[c.openingLine, c.instructions, c.overview, c.style, c.rules].map(t => String(t ?? "")));
  if (!keys.length) return [];
  const r = await db.query<{ key: string; missing: number }>(`select k as key, count(*)::int as missing from unnest($3::text[]) k
      join contacts ct on ct.tenant_id=$1 and ct.list_id=$2 and ($4::text is null or $4 = any(ct.tags)) and coalesce(ct.custom->>k,'') = ''
    group by k order by k`, [tenantId, listId, keys, tag || null]);
  return r.rows;
}

/** Columns and one sample contact from the lists this member may see. One-off and test calls are left out. */
export async function contactVars(tenantId: string, branchIds?: BranchIds): Promise<ContactVars> {
  const params: unknown[] = [tenantId];
  const where = `c.tenant_id=$1 and l.name <> 'On-demand calls' and ${branchCond(branchIds, "l.branch_id", params)}`;
  const from = `from contacts c join contact_lists l on l.id=c.list_id where ${where}`;
  const [cols, sample] = await Promise.all([
    pool.query<{ k: string }>(`select distinct k from (select c.custom ${from} order by c.created_at desc limit 5000) x, jsonb_object_keys(x.custom) k order by k limit 40`, params),
    pool.query<{ name: string; custom: Record<string, unknown> }>(`select c.name, c.custom ${from} order by c.created_at desc limit 1`, params),
  ]);
  const s = sample.rows[0];
  return {
    columns: cols.rows.map(r => r.k),
    sample: s ? { name: s.name, custom: Object.fromEntries(Object.entries(s.custom ?? {}).map(([k, v]) => [k, String(v)])) } : null,
  };
}
