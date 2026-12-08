import type { Pool } from "pg";
import { deleteStoredRecordings, storageEnv, type StorageEnv } from "./storage";

export interface RetentionSummary { tenants: number; transcripts: number; recordings: number; summaries: number }

/**
 * Data-retention purge by `tenants.retention_days` (null/0 = keep forever). For conversations older than the window it deletes transcripts,
 * removes recordings (stored objects deleted; the pointer cleared) and clears the free-text call summary. It deliberately KEEPS the
 * conversation row, usage_records, wallet/invoice rows, extracted_results and audit_logs (billing + statutory records, aggregate dashboards),
 * and writes one append-only audit row per tenant per run that actually purged something. Idempotent.
 */
export async function purgeExpiredData(pool: Pool, now = new Date(), storage: StorageEnv | null = storageEnv(), batch = 5000): Promise<RetentionSummary> {
  const sum: RetentionSummary = { tenants: 0, transcripts: 0, recordings: 0, summaries: 0 };
  const tenants = (await pool.query("select id, retention_days from tenants where retention_days is not null and retention_days > 0")).rows;
  for (const t of tenants) {
    const cutoff = new Date(now.getTime() - Number(t.retention_days) * 86400000);
    const old = (await pool.query("select id, recording_path from conversations where tenant_id=$1 and created_at < $2 order by created_at limit $3", [t.id, cutoff, batch])).rows;
    if (!old.length) continue;
    const ids = old.map(r => r.id as string);
    const paths = old.map(r => r.recording_path as string | null).filter((p): p is string => !!p);
    if (paths.length) await deleteStoredRecordings(paths, storage);
    const rec = await pool.query("update conversations set recording_path=null where tenant_id=$1 and id = any($2) and recording_path is not null", [t.id, ids]);
    const tr = await pool.query("delete from transcripts where tenant_id=$1 and conversation_id = any($2)", [t.id, ids]);
    const su = await pool.query("update conversations set summary=null where tenant_id=$1 and id = any($2) and summary is not null", [t.id, ids]);
    // The proof quote is the caller's own words, so it goes with the transcript.
    await pool.query(`update extracted_results set "values" = "values" - '_said' where tenant_id=$1 and conversation_id = any($2) and "values" ? '_said'`, [t.id, ids]);
    const n = { transcripts: tr.rowCount ?? 0, recordings: rec.rowCount ?? 0, summaries: su.rowCount ?? 0 };
    if (n.transcripts + n.recordings + n.summaries === 0) continue;
    sum.tenants++; sum.transcripts += n.transcripts; sum.recordings += n.recordings; sum.summaries += n.summaries;
    await pool.query("insert into audit_logs(tenant_id,action,target_type,target_id,meta) values ($1::uuid,'retention.purge','tenant',$1::text,$2)", [t.id, JSON.stringify({ retention_days: t.retention_days, cutoff: cutoff.toISOString(), ...n })]);
  }
  return sum;
}
