import type { Pool } from "pg";
import { makeZip } from "./zip";

type Q = Pick<Pool, "query">;
/** Columns that are credentials, never exported (jsonb key removal per table). */
export const SECRET_COLUMNS: Record<string, string[]> = { webhooks: ["secret"], api_keys: ["key_hash"], gbp_connections: ["refresh_token_enc", "access_token_enc"] };
export const EXPORT_ROW_CAP = 200_000;

export interface TenantExport {
  exportedAt: string; tenantId: string; schemaNote: string;
  tables: Record<string, { rows: Record<string, unknown>[]; truncated: boolean }>;
}

const quote = (id: string) => `"${id.replace(/"/g, '""')}"`;

/** Every base table in the app schema that has a tenant_id column (so new tenant tables are exported automatically). */
export async function tenantTables(db: Q): Promise<string[]> {
  const r = await db.query(`select c.table_name from information_schema.columns c
    join information_schema.tables t on t.table_schema=c.table_schema and t.table_name=c.table_name and t.table_type='BASE TABLE'
    where c.table_schema=current_schema() and c.column_name='tenant_id' order by c.table_name`);
  return r.rows.map(x => x.table_name as string);
}

/** All of one tenant's data as plain JSON. Always filtered by tenant_id; secrets removed. */
export async function buildTenantExport(db: Q, tenantId: string, now = new Date()): Promise<TenantExport> {
  const out: TenantExport = { exportedAt: now.toISOString(), tenantId, schemaNote: "One entry per table. Money is in paise (1 rupee = 100 paise). Times are UTC.", tables: {} };
  const t = await db.query("select to_jsonb(t) as row from tenants t where id=$1", [tenantId]);
  out.tables.tenants = { rows: t.rows.map(r => r.row), truncated: false };
  for (const name of await tenantTables(db)) {
    if (name === "tenants") continue;
    const strip = (SECRET_COLUMNS[name] ?? []).map(c => ` - '${c.replace(/'/g, "''")}'`).join("");
    const r = await db.query(`select to_jsonb(x)${strip} as row from ${quote(name)} x where x.tenant_id=$1 limit ${EXPORT_ROW_CAP + 1}`, [tenantId]);
    const truncated = r.rows.length > EXPORT_ROW_CAP;
    out.tables[name] = { rows: (truncated ? r.rows.slice(0, EXPORT_ROW_CAP) : r.rows).map(x => x.row), truncated };
  }
  return out;
}

export const exportJson = (e: TenantExport): string => JSON.stringify({ exportedAt: e.exportedAt, tenantId: e.tenantId, note: e.schemaNote, tables: Object.fromEntries(Object.entries(e.tables).map(([k, v]) => [k, v.rows])) }, null, 2);

/** ZIP with one JSON file per table plus a manifest. */
export function exportZip(e: TenantExport): Buffer {
  const enc = (s: string) => new TextEncoder().encode(s);
  const manifest = { exportedAt: e.exportedAt, tenantId: e.tenantId, note: e.schemaNote, tables: Object.fromEntries(Object.entries(e.tables).map(([k, v]) => [k, { rows: v.rows.length, truncated: v.truncated }])) };
  return makeZip([
    { name: "manifest.json", data: enc(JSON.stringify(manifest, null, 2)) },
    { name: "README.txt", data: enc("Data export. Each .json file is one table of your account's data. Secrets (webhook signing secrets, API key hashes) are not included.\nQuestions: contact support.\n") },
    ...Object.entries(e.tables).map(([k, v]) => ({ name: `${k}.json`, data: enc(JSON.stringify(v.rows, null, 2)) })),
  ], new Date(e.exportedAt));
}
