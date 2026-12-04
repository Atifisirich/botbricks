import { createHash, randomBytes } from "node:crypto";
import { validateWebhookUrl as validateUrl } from "@botbricks/jobs";
import { UserError, assertAdmin, audit, isUuid, type Ctx, type Db } from "../campaigns/common";
import { isRestricted } from "../auth/branch";

/* ---------- API keys: only a sha256 hash + display prefix are stored ---------- */

export const API_KEY_PREFIX = "bb_live_";
export const hashApiKey = (key: string) => createHash("sha256").update(key, "utf8").digest("hex");

/** 256 bits of randomness, URL-safe. `prefix` (first 12 chars) is stored so users can recognise a key. */
export function generateApiKey(): { key: string; prefix: string; hash: string } {
  const key = API_KEY_PREFIX + randomBytes(32).toString("base64url");
  return { key, prefix: key.slice(0, 12), hash: hashApiKey(key) };
}

export interface ApiKeyRow { id: string; name: string; prefix: string; created_at: Date; revoked_at: Date | null; branch_ids: string[] }

/** A branch-restricted admin sees only keys that sit wholly inside their branches. */
export async function listApiKeys(db: Db, tenantId: string, branchIds?: readonly string[]): Promise<ApiKeyRow[]> {
  if (isRestricted(branchIds)) return (await db.query("select id,name,prefix,created_at,revoked_at,branch_ids from api_keys where tenant_id=$1 and cardinality(branch_ids) > 0 and branch_ids <@ $2::uuid[] order by created_at desc", [tenantId, [...branchIds]])).rows;
  return (await db.query("select id,name,prefix,created_at,revoked_at,branch_ids from api_keys where tenant_id=$1 order by created_at desc", [tenantId])).rows;
}

/**
 * Tenant admin only. The plaintext key is returned once and never stored.
 * `branchIds` limits the key to those branches (empty = all). A branch-restricted admin can only create keys inside their own branches,
 * and never an unrestricted key.
 */
export async function createApiKey(db: Db, ctx: Ctx, name: string, branchIds: string[] = []): Promise<{ id: string; key: string; prefix: string }> {
  assertAdmin(ctx);
  const n = name.trim();
  if (!n) throw new UserError("Give the key a name so you can recognise it later, e.g. “AutoEd sync”.");
  let scope = [...new Set(branchIds.filter(isUuid))];
  if (isRestricted(ctx.branchIds)) {
    if (scope.some(b => !ctx.branchIds!.includes(b))) throw new UserError("You do not have access to that branch.");
    if (!scope.length) scope = [...ctx.branchIds];
  }
  if (scope.length && (await db.query("select count(*)::int n from branches where tenant_id=$1 and id = any($2::uuid[])", [ctx.tenantId, scope])).rows[0].n !== scope.length)
    throw new UserError("That branch was not found.");
  const g = generateApiKey();
  const r = await db.query("insert into api_keys(tenant_id,name,key_hash,prefix,created_by,branch_ids) values ($1,$2,$3,$4,$5,$6) returning id", [ctx.tenantId, n.slice(0, 80), g.hash, g.prefix, ctx.userId, scope]);
  await audit(db, ctx, "api_key.create", "api_key", r.rows[0].id, { prefix: g.prefix, branchIds: scope });
  return { id: r.rows[0].id, key: g.key, prefix: g.prefix };
}

export async function revokeApiKey(db: Db, ctx: Ctx, id: string): Promise<void> {
  assertAdmin(ctx);
  // A restricted admin may only revoke keys that sit wholly inside their branches (never a tenant-wide key).
  const cond = isRestricted(ctx.branchIds) ? " and cardinality(branch_ids) > 0 and branch_ids <@ $3::uuid[]" : "";
  const r = await db.query(`update api_keys set revoked_at=now() where id=$1 and tenant_id=$2 and revoked_at is null${cond}`, isRestricted(ctx.branchIds) ? [id, ctx.tenantId, ctx.branchIds] : [id, ctx.tenantId]);
  if (!r.rowCount) throw new UserError("That key was not found or is already revoked.");
  await audit(db, ctx, "api_key.revoke", "api_key", id);
}

/** For the REST API: resolve a presented key to its tenant. Returns null for unknown or revoked keys. */
export async function verifyApiKey(db: Db, presented: string): Promise<{ tenantId: string; keyId: string; branchIds: string[] } | null> {
  if (!presented.startsWith(API_KEY_PREFIX) || presented.length > 200) return null;
  const r = (await db.query("select k.id, k.tenant_id, k.branch_ids from api_keys k join tenants t on t.id=k.tenant_id where k.key_hash=$1 and k.revoked_at is null and t.status <> 'suspended'", [hashApiKey(presented)])).rows[0];
  return r ? { tenantId: r.tenant_id, keyId: r.id, branchIds: r.branch_ids ?? [] } : null;
}

/* ---------- outgoing webhooks ---------- */

export const WEBHOOK_EVENTS = [
  { value: "conversation.completed", label: "A call finished (results ready)" },
  { value: "campaign.completed", label: "A campaign finished" },
  { value: "gbp.review.received", label: "A new Google review arrived (Google Business Profile)" },
  { value: "gbp.post.published", label: "A Google post was published (Google Business Profile)" },
] as const;

/** Static SSRF guard shared with the sender (delivery additionally re-resolves DNS and requires public IPs). */
export const validateWebhookUrl = validateUrl;

export interface WebhookRow { id: string; url: string; events: string[]; enabled: boolean; secret_hint: string }
export const newWebhookSecret = () => "whsec_" + randomBytes(24).toString("hex");

export async function listWebhooks(db: Db, tenantId: string): Promise<WebhookRow[]> {
  return (await db.query("select id,url,events,enabled,'…'||right(secret,4) as secret_hint from webhooks where tenant_id=$1 order by url", [tenantId])).rows;
}

function cleanEvents(events: string[]): string[] {
  const ok = new Set<string>(WEBHOOK_EVENTS.map(e => e.value));
  const out = [...new Set(events)].filter(e => ok.has(e));
  if (!out.length) throw new UserError("Choose at least one event to send.");
  return out;
}

/** The signing secret is generated here (server-side) and returned once. */
export async function createWebhook(db: Db, ctx: Ctx, url: string, events: string[]): Promise<{ id: string; secret: string }> {
  assertAdmin(ctx);
  const err = validateWebhookUrl(url); if (err) throw new UserError(err);
  const ev = cleanEvents(events);
  const secret = newWebhookSecret();
  const r = await db.query("insert into webhooks(tenant_id,url,secret,events) values ($1,$2,$3,$4) returning id", [ctx.tenantId, url.trim(), secret, ev]);
  await audit(db, ctx, "webhook.create", "webhook", r.rows[0].id, { url: url.trim(), events: ev });
  return { id: r.rows[0].id, secret };
}

export async function updateWebhook(db: Db, ctx: Ctx, id: string, p: { url?: string; events?: string[]; enabled?: boolean }): Promise<void> {
  assertAdmin(ctx);
  if (!isUuid(id)) throw new UserError("That webhook was not found.");
  const sets: string[] = []; const params: unknown[] = [id, ctx.tenantId];
  const add = (c: string, v: unknown) => { params.push(v); sets.push(`${c}=$${params.length}`); };
  if (p.url !== undefined) { const e = validateWebhookUrl(p.url); if (e) throw new UserError(e); add("url", p.url.trim()); }
  if (p.events !== undefined) add("events", cleanEvents(p.events));
  if (p.enabled !== undefined) add("enabled", p.enabled);
  if (!sets.length) return;
  const r = await db.query(`update webhooks set ${sets.join(", ")} where id=$1 and tenant_id=$2`, params);
  if (!r.rowCount) throw new UserError("That webhook was not found.");
  await audit(db, ctx, "webhook.update", "webhook", id, { ...p });
}

/** Issue a new signing secret (old one stops working immediately). Returned once. */
export async function rotateWebhookSecret(db: Db, ctx: Ctx, id: string): Promise<string> {
  assertAdmin(ctx);
  const secret = newWebhookSecret();
  const r = await db.query("update webhooks set secret=$3 where id=$1 and tenant_id=$2", [id, ctx.tenantId, secret]);
  if (!r.rowCount) throw new UserError("That webhook was not found.");
  await audit(db, ctx, "webhook.rotate_secret", "webhook", id);
  return secret;
}

export async function deleteWebhook(db: Db, ctx: Ctx, id: string): Promise<void> {
  assertAdmin(ctx);
  const r = await db.query("delete from webhooks where id=$1 and tenant_id=$2", [id, ctx.tenantId]);
  if (!r.rowCount) throw new UserError("That webhook was not found.");
  await audit(db, ctx, "webhook.delete", "webhook", id);
}

export interface DeliveryRow { id: string; event: string; url: string; status: string; attempts: number; last_status_code: number | null; last_error: string | null; created_at: Date; delivered_at: Date | null; next_attempt_at: Date }
/** Recent outgoing webhook deliveries for the tenant (delivery log on the integrations page). */
export async function listWebhookDeliveries(db: Db, tenantId: string, limit = 25): Promise<DeliveryRow[]> {
  return (await db.query(`select d.id, d.event, w.url, d.status, d.attempts, d.last_status_code, d.last_error, d.created_at, d.delivered_at, d.next_attempt_at
    from webhook_deliveries d join webhooks w on w.id=d.webhook_id and w.tenant_id=d.tenant_id where d.tenant_id=$1 order by d.created_at desc limit $2`, [tenantId, limit])).rows;
}
