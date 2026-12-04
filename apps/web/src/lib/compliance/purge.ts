import type { Pool } from "pg";
import { UserError, tx } from "../campaigns/common";
import { deletionState } from "./deletion";

/**
 * Super-admin purge of a tenant's operational and personal data. Not reachable from tenant screens.
 *
 * Deleted: conversations (+ transcripts, extracted results, events), campaigns, contacts and lists, agents (+ versions, fields,
 * knowledge), dashboards, workflows, webhooks, API keys, the tenant's DNC list, interest rows, branches and memberships.
 * Kept on purpose (statutory record keeping for GST / audit): the tenant row (suspended, retention cleared), invoices, payments,
 * wallet transactions, usage records, subscriptions, entitlements, rate cards and the audit log.
 *
 * Returns recording file paths so the caller can delete the objects from storage (the database only holds the path).
 */
export async function purgeTenantData(db: Pool, tenantId: string, actorId: string, opts: { force?: boolean } = {}): Promise<{ deleted: Record<string, number>; recordingPaths: string[] }> {
  return tx(db, async c => {
    const t = (await c.query("select name from tenants where id=$1 for update", [tenantId])).rows[0];
    if (!t) throw new UserError("Tenant not found.");
    if (!opts.force && (await deletionState(c, tenantId)).state !== "pending") throw new UserError("There is no pending deletion request for this tenant. Ask the tenant admin to submit one, or pass force for a legal/contractual removal.");

    const recordingPaths = (await c.query("select recording_path from conversations where tenant_id=$1 and recording_path is not null", [tenantId])).rows.map(r => r.recording_path as string);
    const deleted: Record<string, number> = {};
    // Order matters: conversations reference campaigns and agents without cascading.
    for (const table of ["gbp_posts", "gbp_reviews", "gbp_locations", "gbp_connections", "conversations", "campaigns", "contacts", "contact_lists", "dashboards", "knowledge_docs", "workflows", "agents", "webhooks", "api_keys", "dnc_entries", "product_interest", "branches", "memberships"]) {
      const r = await c.query(`delete from ${table} where tenant_id=$1`, [tenantId]);
      deleted[table] = r.rowCount ?? 0;
    }
    await c.query("update tenants set status='suspended', retention_days=null where id=$1", [tenantId]);
    await c.query("update phone_numbers set agent_id=null where tenant_id=$1", [tenantId]);
    await c.query("insert into audit_logs(tenant_id,actor_id,action,target_type,target_id,meta) values ($1,$2,'tenant.purged','tenant',$4,$3)",
      [tenantId, actorId, JSON.stringify({ deleted, recordings: recordingPaths.length, forced: !!opts.force }), tenantId]);
    return { deleted, recordingPaths };
  });
}
