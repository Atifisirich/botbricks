import type { Pool } from "pg";
import { UserError, assertAdmin, audit, tx, type Ctx } from "../campaigns/common";

/** Retention for call recordings and transcripts. A tenant that never chose one gets the platform default. */
export const DEFAULT_RETENTION_DAYS = 365;
export const RETENTION_OPTIONS = [30, 90, 180, 365, 730] as const;

export const effectiveRetention = (days: number | null | undefined) => days ?? DEFAULT_RETENTION_DAYS;

export async function setRetention(db: Pool, ctx: Ctx, days: number | null): Promise<void> {
  assertAdmin(ctx);
  if (days !== null && !(RETENTION_OPTIONS as readonly number[]).includes(days)) throw new UserError("Choose one of the listed retention periods.");
  await tx(db, async c => {
    const before = (await c.query("select retention_days from tenants where id=$1 for update", [ctx.tenantId])).rows[0];
    if (!before) throw new UserError("We could not find your account.");
    await c.query("update tenants set retention_days=$2 where id=$1", [ctx.tenantId, days]);
    await audit(c, ctx, "tenant.retention_changed", "tenant", ctx.tenantId, { from: before.retention_days, to: days });
  });
}

/**
 * Daily job body (call from the cron route): removes transcripts and recording references older than each tenant's retention.
 * Extracted results, usage and billing records are kept: they are business records, not recordings. Returns the recording paths
 * that were detached so the caller can delete the stored files. Idempotent.
 */
export async function enforceRetention(db: Pick<Pool, "query">, now = new Date()): Promise<{ transcripts: number; recordingPaths: string[] }> {
  const cutoff = `($1::timestamptz - make_interval(days => coalesce(t.retention_days, ${DEFAULT_RETENTION_DAYS})))`;
  const rec = await db.query(`with old as (
      select c.id, c.recording_path from conversations c join tenants t on t.id=c.tenant_id
      where c.recording_path is not null and coalesce(c.ended_at, c.created_at) < ${cutoff})
    update conversations c set recording_path=null from old where c.id=old.id returning old.recording_path`, [now]);
  const tr = await db.query(`delete from transcripts tr using conversations c join tenants t on t.id=c.tenant_id
      where tr.conversation_id=c.id and coalesce(c.ended_at, c.created_at) < ${cutoff}`, [now]);
  return { transcripts: tr.rowCount ?? 0, recordingPaths: rec.rows.map(r => r.recording_path as string) };
}
