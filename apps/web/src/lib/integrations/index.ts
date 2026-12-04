import { createHash, randomBytes } from "node:crypto";
import { UserError, assertAdmin, audit, isUuid, type Ctx, type Db } from "../campaigns/common";

/* ---------- API keys: only a sha256 hash + display prefix are stored ---------- */

export const API_KEY_PREFIX = "bb_live_";
export const hashApiKey = (key: string) => createHash("sha256").update(key, "utf8").digest("hex");

/** 256 bits of randomness, URL-safe. `prefix` (first 12 chars) is stored so users can recognise a key. */
export function generateApiKey(): { key: string; prefix: string; hash: string } {
  const key = API_KEY_PREFIX + randomBytes(32).toString("base64url");
  return { key, prefix: key.slice(0, 12), hash: hashApiKey(key) };
}

export interface ApiKeyRow { id: string; name: string; prefix: string; created_at: Date; revoked_at: Date | null }

export async function listApiKeys(db: Db, tenantId: string): Promise<ApiKeyRow[]> {
  return (await db.query("select id,name,prefix,created_at,revoked_at from api_keys where tenant_id=$1 order by created_at desc", [tenantId])).rows;
}

/** Tenant admin only. The plaintext key is returned once and never stored. */
export async function createApiKey(db: Db, ctx: Ctx, name: string): Promise<{ id: string; key: string; prefix: string }> {
  assertAdmin(ctx);
  const n = name.trim();
  if (!n) throw new UserError("Give the key a name so you can recognise it later, e.g. “AutoEd sync”.");
  const g = generateApiKey();
  const r = await db.query("insert into api_keys(tenant_id,name,key_hash,prefix,created_by) values ($1,$2,$3,$4,$5) returning id", [ctx.tenantId, n.slice(0, 80), g.hash, g.prefix, ctx.userId]);
  await audit(db, ctx, "api_key.create", "api_key", r.rows[0].id, { prefix: g.prefix });
  return { id: r.rows[0].id, key: g.key, prefix: g.prefix };
}

export async function revokeApiKey(db: Db, ctx: Ctx, id: string): Promise<void> {
  assertAdmin(ctx);
  const r = await db.query("update api_keys set revoked_at=now() where id=$1 and tenant_id=$2 and revoked_at is null", [id, ctx.tenantId]);
  if (!r.rowCount) throw new UserError("That key was not found or is already revoked.");
  await audit(db, ctx, "api_key.revoke", "api_key", id);
}

/** For the REST API: resolve a presented key to its tenant. Returns null for unknown or revoked keys. */
export async function verifyApiKey(db: Db, presented: string): Promise<{ tenantId: string; keyId: string } | null> {
  if (!presented.startsWith(API_KEY_PREFIX) || presented.length > 200) return null;
  const r = (await db.query("select id, tenant_id from api_keys where key_hash=$1 and revoked_at is null", [hashApiKey(presented)])).rows[0];
  return r ? { tenantId: r.tenant_id, keyId: r.id } : null;
}

/* ---------- outgoing webhooks ---------- */

export const WEBHOOK_EVENTS = [
  { value: "conversation.completed", label: "A call finished (results ready)" },
  { value: "campaign.completed", label: "A campaign finished" },
] as const;

/** https only, and never an address that points inside a network (basic SSRF guard; the sender must also re-check at delivery time). */
export function validateWebhookUrl(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return "Enter a full web address, e.g. https://example.com/hooks/botbricks."; }
  if (u.protocol !== "https:") return "Webhook addresses must start with https://.";
  if (u.username || u.password) return "Do not put a username or password in the address.";
  const h = u.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || !h.includes(".") && !h.includes(":")) return "That address points to a private network. Use a public address.";
  if (/^\[/.test(h) || h.includes(":")) return "IP addresses are not allowed; use a domain name.";
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 10 || a === 127 || a === 0 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return "That address points to a private network. Use a public address.";
  }
  return null;
}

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
