import { pool } from "../db";
import { branchCond, type BranchIds } from "../auth/branch";

export interface ContactVars {
  /** Column keys found in the business's contact lists, usable as {{key}}. */
  columns: string[];
  /** A recent contact used to preview what the agent will say. */
  sample: { name: string; custom: Record<string, string> } | null;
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
