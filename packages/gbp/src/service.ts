/**
 * Google Business Profile service: connection, location → branch/agent mapping, review sync + AI drafts + approval + publish,
 * posts (draft → approve → scheduled publish), metering and events. Every query is scoped by tenant_id taken from the caller's
 * session context (GbpCtx) or, for the cron path, from the row being processed. The web app connects as the service role,
 * so this scoping matters as much as RLS.
 *
 * Conversation model: each review = one conversation (channel 'gbp', direction 'inbound', provider 'google' | 'gbp_mock').
 * It is stored as status 'completed' + processed_at at ingestion on purpose: voice code treats queued/in_progress rows as live
 * calls (calling concurrency and the stale-call closer), and a review is a finished inbound message. The reply lifecycle lives in
 * gbp_reviews.status; `conversation.completed` is emitted when the reply is published (or answered outside BotBricks / skipped).
 */
import type { Pool, PoolClient } from "pg";
import { meterUnits } from "@botbricks/billing";
import type { LlmClient } from "@botbricks/dashboards";
import { decryptSecret, encryptSecret, tokenKeyFromEnv } from "./crypto";
import { draftPost, draftReviewReply, extractedValues, llmFromEnv, sentimentScore, type AgentPersona } from "./draft";
import { GoogleGbpProvider } from "./google";
import { MockGbpProvider } from "./mock";
import { oauthConfigFromEnv, refreshAccessToken, tokenFresh } from "./oauth";
import {
  DEFAULT_GBP_RATE_PAISE, UserError, assertCanApprove, assertCanEdit, assertCanManage, branchOk, canAffordUnit, cleanHttpsUrl, cleanPostSummary, cleanReply,
  gbpGate, shouldAutoPublish,
} from "./rules";
import { GbpAuthRevokedError, NOOP_EVENTS, type CtaType, type GbpCtx, type GbpEventSink, type GbpPostInput, type GbpProvider, type GbpReview, type PostTopic } from "./types";

export type Db = Pool;
type Q = Pool | PoolClient;
type Env = Record<string, string | undefined>;

export interface GbpDeps {
  env?: Env; fetch?: typeof fetch; now?: () => Date; llm?: LlmClient | null; events?: GbpEventSink;
  /** Test/dev override: use this provider instead of building one from the connection. */
  provider?: GbpProvider; log?: (o: Record<string, unknown>) => void;
}
const envOf = (d: GbpDeps) => d.env ?? process.env;
const nowOf = (d: GbpDeps) => (d.now ?? (() => new Date()))();
const llmOf = (d: GbpDeps) => (d.llm !== undefined ? d.llm : llmFromEnv(envOf(d), d.fetch));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (s: unknown): s is string => typeof s === "string" && UUID.test(s);

async function tx<T>(db: Db, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await db.connect();
  try { await c.query("begin"); const r = await fn(c); await c.query("commit"); return r; }
  catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }
}
async function audit(q: Q, tenantId: string, actorId: string | null, action: string, targetType: string, targetId: string | null, meta: Record<string, unknown> = {}) {
  await q.query("insert into audit_logs(tenant_id,actor_id,action,target_type,target_id,meta) values ($1,$2,$3,$4,$5,$6)", [tenantId, actorId, action, targetType, targetId, JSON.stringify(meta)]);
}

// ===================================================================== gate
export async function gbpProductId(q: Q): Promise<string> {
  const r = (await q.query("select id from products where slug='gbp'")).rows[0];
  if (!r) throw new UserError("The Google Business Profile product is not set up yet (run the catalogue seed).");
  return r.id;
}
/** Is GBP usable for this tenant? (product launched or GBP_ENABLED=on) AND an unexpired 'gbp' entitlement. */
export async function loadGate(q: Q, tenantId: string, env: Env = process.env, now = new Date()) {
  const r = (await q.query(`select p.launched, e.expires_at, (e.tenant_id is not null) as has_ent from products p
    left join entitlements e on e.product_id=p.id and e.tenant_id=$1 where p.slug='gbp'`, [tenantId])).rows[0];
  return gbpGate({ productLaunched: !!r?.launched, envFlag: env.GBP_ENABLED, entitlement: r?.has_ent ? { expiresAt: r.expires_at ? new Date(r.expires_at) : null } : null, now });
}
export async function requireGate(q: Q, tenantId: string, env?: Env, now?: Date) {
  const g = await loadGate(q, tenantId, env, now);
  if (!g.enabled) throw new UserError("Google Business Profile agents are not available yet.");
  if (!g.entitled) throw new UserError("Your business does not have a Google Business Profile plan, or it has expired.");
  return g;
}

// ===================================================================== connection
export interface ConnectionRow { id: string; tenant_id: string; provider: "google" | "mock"; status: string; google_email: string | null; connected_at: Date; last_sync_at: Date | null; last_error: string | null }
export async function getConnection(q: Q, tenantId: string): Promise<ConnectionRow | null> {
  return (await q.query("select id,tenant_id,provider,status,google_email,connected_at,last_sync_at,last_error from gbp_connections where tenant_id=$1", [tenantId])).rows[0] ?? null;
}

/** Store a fresh Google grant (tokens encrypted with GBP_TOKEN_KEY, tenant id as associated data). Tenant admin only. */
export async function saveGoogleConnection(db: Db, ctx: GbpCtx, t: { accessToken: string; refreshToken: string; expiresAt: Date; scope?: string; email?: string }, env: Env = process.env): Promise<string> {
  assertCanManage(ctx);
  const key = tokenKeyFromEnv(env);
  const r = await db.query(`insert into gbp_connections(tenant_id,provider,status,google_email,refresh_token_enc,access_token_enc,access_token_expires_at,scope,connected_by,connected_at,last_error)
    values ($1,'google','active',$2,$3,$4,$5,$6,$7,now(),null)
    on conflict (tenant_id) do update set provider='google', status='active', google_email=excluded.google_email, refresh_token_enc=excluded.refresh_token_enc,
      access_token_enc=excluded.access_token_enc, access_token_expires_at=excluded.access_token_expires_at, scope=excluded.scope, connected_by=excluded.connected_by, connected_at=now(), last_error=null
    returning id`, [ctx.tenantId, t.email ?? null, encryptSecret(t.refreshToken, key, ctx.tenantId), encryptSecret(t.accessToken, key, ctx.tenantId), t.expiresAt, t.scope ?? null, ctx.userId]);
  await audit(db, ctx.tenantId, ctx.userId, "gbp.connect", "gbp_connection", r.rows[0].id, { provider: "google", google_email: t.email ?? null });
  return r.rows[0].id;
}

/** Local/demo: connect the mock provider (no Google). Refused in production unless GBP_ALLOW_MOCK=1. */
export async function connectMock(db: Db, ctx: GbpCtx, env: Env = process.env): Promise<string> {
  assertCanManage(ctx);
  if (env.NODE_ENV === "production" && env.GBP_ALLOW_MOCK !== "1") throw new UserError("The sample (mock) Google account is only available outside production.");
  const r = await db.query(`insert into gbp_connections(tenant_id,provider,status,google_email,connected_by) values ($1,'mock','active','demo@example.com',$2)
    on conflict (tenant_id) do update set provider='mock', status='active', google_email='demo@example.com', refresh_token_enc=null, access_token_enc=null,
      access_token_expires_at=null, connected_by=excluded.connected_by, connected_at=now(), last_error=null returning id`, [ctx.tenantId, ctx.userId]);
  await audit(db, ctx.tenantId, ctx.userId, "gbp.connect", "gbp_connection", r.rows[0].id, { provider: "mock" });
  return r.rows[0].id;
}

/** Disconnect: tokens are wiped (best-effort revoke is the caller's job); listings, reviews and history are kept. */
export async function disconnect(db: Db, ctx: GbpCtx, env: Env = process.env): Promise<{ refreshToken: string | null }> {
  assertCanManage(ctx);
  const row = (await db.query("select id, refresh_token_enc from gbp_connections where tenant_id=$1", [ctx.tenantId])).rows[0];
  if (!row) throw new UserError("Google Business Profile is not connected.");
  let refreshToken: string | null = null;
  if (row.refresh_token_enc) { try { refreshToken = decryptSecret(row.refresh_token_enc, tokenKeyFromEnv(env), ctx.tenantId); } catch { /* key rotated: nothing to revoke */ } }
  await db.query("update gbp_connections set status='revoked', refresh_token_enc=null, access_token_enc=null, access_token_expires_at=null where id=$1 and tenant_id=$2", [row.id, ctx.tenantId]);
  await db.query("update gbp_locations set enabled=false where tenant_id=$1", [ctx.tenantId]);
  await audit(db, ctx.tenantId, ctx.userId, "gbp.disconnect", "gbp_connection", row.id);
  return { refreshToken };
}

/**
 * A valid access token for the tenant's Google connection: cached (encrypted) until 2 minutes before expiry, otherwise refreshed
 * with the stored refresh token. A revoked grant flips the connection to 'revoked' so sync stops and the UI asks to reconnect.
 */
export async function accessTokenFor(db: Db, tenantId: string, d: GbpDeps, force = false): Promise<string> {
  const env = envOf(d), now = nowOf(d);
  const cfg = oauthConfigFromEnv(env, d.fetch);
  if (!cfg) throw new UserError("Google sign-in is not configured on this server (GOOGLE_GBP_CLIENT_ID / GOOGLE_GBP_CLIENT_SECRET).");
  const key = tokenKeyFromEnv(env);
  const row = (await db.query("select id, status, refresh_token_enc, access_token_enc, access_token_expires_at from gbp_connections where tenant_id=$1 and provider='google'", [tenantId])).rows[0];
  if (!row || row.status !== "active" || !row.refresh_token_enc) throw new GbpAuthRevokedError("Google Business Profile is not connected.");
  if (!force && row.access_token_enc && tokenFresh(row.access_token_expires_at ? new Date(row.access_token_expires_at) : null, now)) return decryptSecret(row.access_token_enc, key, tenantId);
  try {
    const t = await refreshAccessToken(cfg, decryptSecret(row.refresh_token_enc, key, tenantId), now);
    await db.query(`update gbp_connections set access_token_enc=$2, access_token_expires_at=$3, refresh_token_enc=coalesce($4, refresh_token_enc), last_error=null where id=$1`,
      [row.id, encryptSecret(t.accessToken, key, tenantId), t.expiresAt, t.refreshToken ? encryptSecret(t.refreshToken, key, tenantId) : null]);
    return t.accessToken;
  } catch (e) {
    if (e instanceof GbpAuthRevokedError) await db.query("update gbp_connections set status='revoked', access_token_enc=null, last_error=$2 where id=$1", [row.id, e.message]);
    throw e;
  }
}

/** The provider behind a tenant's connection (or the override in deps). */
export async function providerFor(db: Db, tenantId: string, d: GbpDeps = {}): Promise<GbpProvider> {
  if (d.provider) return d.provider;
  const c = await getConnection(db, tenantId);
  if (!c || c.status !== "active") throw new UserError("Connect Google Business Profile first (Settings → Integrations).");
  if (c.provider === "mock") return new MockGbpProvider(() => nowOf(d));
  return new GoogleGbpProvider({ fetch: d.fetch, accessToken: force => accessTokenFor(db, tenantId, d, force) });
}

// ===================================================================== locations
export interface LocationRow { id: string; title: string; address: string | null; account_name: string; location_name: string; branch_id: string | null; branch_name: string | null; agent_id: string | null; agent_name: string | null; enabled: boolean; auto_publish_positive: boolean; last_synced_at: Date | null; last_error: string | null }

/** Pull the account's listings from Google and upsert them (new ones start disabled until mapped). */
export async function refreshLocations(db: Db, ctx: GbpCtx, d: GbpDeps = {}): Promise<number> {
  assertCanManage(ctx);
  const conn = (await db.query("select id from gbp_connections where tenant_id=$1 and status='active'", [ctx.tenantId])).rows[0];
  if (!conn) throw new UserError("Connect Google Business Profile first.");
  const p = await providerFor(db, ctx.tenantId, d);
  let n = 0;
  for (const a of await p.listAccounts()) for (const l of await p.listLocations(a.name)) {
    if (!l.name) continue;
    await db.query(`insert into gbp_locations(tenant_id,connection_id,account_name,location_name,title,address) values ($1,$2,$3,$4,$5,$6)
      on conflict (tenant_id, location_name) do update set connection_id=excluded.connection_id, account_name=excluded.account_name, title=excluded.title, address=excluded.address`,
      [ctx.tenantId, conn.id, a.name, l.name, l.title.slice(0, 300), l.address?.slice(0, 500) ?? null]);
    n++;
  }
  await audit(db, ctx.tenantId, ctx.userId, "gbp.locations.refresh", "gbp_connection", conn.id, { count: n });
  return n;
}

export async function listLocations(q: Q, ctx: Pick<GbpCtx, "tenantId" | "branchIds">): Promise<LocationRow[]> {
  const restricted = ctx.branchIds && ctx.branchIds.length ? [...ctx.branchIds] : null;
  return (await q.query(`select l.id, l.title, l.address, l.account_name, l.location_name, l.branch_id, b.name as branch_name, l.agent_id, a.name as agent_name,
      l.enabled, l.auto_publish_positive, l.last_synced_at, l.last_error
    from gbp_locations l left join branches b on b.id=l.branch_id left join agents a on a.id=l.agent_id
    where l.tenant_id=$1 and ($2::uuid[] is null or l.branch_id = any($2::uuid[])) order by l.title`, [ctx.tenantId, restricted])).rows;
}

export async function updateLocation(db: Db, ctx: GbpCtx, id: string, p: { branchId: string | null; agentId: string | null; enabled: boolean; autoPublishPositive: boolean }): Promise<void> {
  assertCanManage(ctx);
  if (!isUuid(id)) throw new UserError("That listing was not found.");
  const loc = (await db.query("select id, branch_id from gbp_locations where id=$1 and tenant_id=$2", [id, ctx.tenantId])).rows[0];
  // A branch-restricted admin may edit their branches' listings, or claim an unmapped listing into one of their branches.
  if (!loc || (loc.branch_id && !branchOk(ctx.branchIds, loc.branch_id))) throw new UserError("That listing was not found.");
  const branchId = p.branchId || null, agentId = p.agentId || null;
  if (branchId) {
    if (!isUuid(branchId) || !(await db.query("select 1 from branches where id=$1 and tenant_id=$2", [branchId, ctx.tenantId])).rowCount) throw new UserError("That branch was not found.");
    if (!branchOk(ctx.branchIds, branchId)) throw new UserError("You do not have access to that branch.");
  } else if (ctx.branchIds?.length) throw new UserError("Choose one of your branches for this listing.");
  if (agentId && (!isUuid(agentId) || !(await db.query("select 1 from agents where id=$1 and tenant_id=$2 and status <> 'archived'", [agentId, ctx.tenantId])).rowCount))
    throw new UserError("That agent was not found.");
  if (p.enabled && !agentId) throw new UserError("Pick the agent that writes replies before turning this listing on.");
  await db.query("update gbp_locations set branch_id=$3, agent_id=$4, enabled=$5, auto_publish_positive=$6 where id=$1 and tenant_id=$2", [id, ctx.tenantId, branchId, agentId, p.enabled, p.autoPublishPositive]);
  await audit(db, ctx.tenantId, ctx.userId, "gbp.location.update", "gbp_location", id, { branchId, agentId, enabled: p.enabled, autoPublishPositive: p.autoPublishPositive });
}

// ===================================================================== agent persona
export async function loadPersona(q: Q, tenantId: string, agentId: string): Promise<AgentPersona> {
  const r = (await q.query(`select a.name, t.name as business, v.config from agents a join tenants t on t.id=a.tenant_id
    left join agent_versions v on v.agent_id=a.id and v.version=a.current_version where a.id=$1 and a.tenant_id=$2`, [agentId, tenantId])).rows[0];
  if (!r) throw new UserError("The agent for this listing no longer exists. Pick another one in Settings → Integrations.");
  const c = (r.config ?? {}) as Record<string, any>;
  const knowledge: string[] = Array.isArray(c.knowledge) ? c.knowledge
    : (await q.query("select content from knowledge_docs where tenant_id=$1 and (agent_id=$2 or agent_id is null) order by created_at, id limit 20", [tenantId, agentId])).rows.map(x => x.content as string);
  return { name: r.name, businessName: r.business, instructions: String(c.instructions ?? ""), languages: Array.isArray(c.languages) && c.languages.length ? c.languages : ["en"], knowledge, tone: typeof c.tone === "string" ? c.tone : undefined };
}

// ===================================================================== reviews: sync
export interface SyncResult { fetched: number; created: number; updated: number; autoPublished: number; errors: number }
interface LocRow { id: string; tenant_id: string; account_name: string; location_name: string; title: string; branch_id: string | null; agent_id: string | null; auto_publish_positive: boolean }

/** Sync one listing's reviews: new reviews become conversations with an AI draft; edits update the row; replies written on Google close the item. */
export async function syncLocation(db: Db, loc: LocRow, provider: GbpProvider, d: GbpDeps = {}): Promise<SyncResult> {
  const res: SyncResult = { fetched: 0, created: 0, updated: 0, autoPublished: 0, errors: 0 };
  if (!loc.agent_id) return res;
  const events = d.events ?? NOOP_EVENTS, now = nowOf(d), llm = llmOf(d);
  const productId = await gbpProductId(db);
  const maxNew = Number(envOf(d).GBP_MAX_NEW_PER_SYNC || "25");
  let token: string | undefined, persona: AgentPersona | null = null;
  try {
    for (let page = 0; page < 3; page++) {
      const r = await provider.listReviews(loc.account_name, loc.location_name, { pageToken: token, pageSize: 50 });
      let sawUnchanged = false;
      for (const rv of r.reviews) {
        res.fetched++;
        const ex = (await db.query("select id, status, conversation_id, review_updated_at from gbp_reviews where tenant_id=$1 and review_name=$2", [loc.tenant_id, rv.name])).rows[0];
        if (ex) {
          const changed = rv.updateTime && (!ex.review_updated_at || new Date(rv.updateTime).getTime() > new Date(ex.review_updated_at).getTime());
          if (!changed) { sawUnchanged = true; continue; }
          await applyReviewUpdate(db, loc, ex, rv, events, now); res.updated++;
          continue;
        }
        if (res.created >= maxNew) continue;   // the rest arrive on the next sync
        persona ??= await loadPersona(db, loc.tenant_id, loc.agent_id);
        const out = await ingestReview(db, loc, productId, rv, persona, llm, events, provider, d, now);
        if (out.created) res.created++;
        if (out.autoPublished) res.autoPublished++;
      }
      token = r.nextPageToken;
      if (!token || sawUnchanged) break;     // newest-first: once we reach known, unchanged reviews the rest are known too
    }
    await db.query("update gbp_locations set last_synced_at=$2, last_error=null where id=$1", [loc.id, now]);
  } catch (e) {
    res.errors++;
    await db.query("update gbp_locations set last_synced_at=$2, last_error=$3 where id=$1", [loc.id, now, String((e as Error).message).slice(0, 300)]);
    if (e instanceof GbpAuthRevokedError) throw e;
    d.log?.({ level: "warn", msg: "gbp sync failed", tenant_id: loc.tenant_id, location_id: loc.id, err: (e as Error).message });
  }
  return res;
}

async function applyReviewUpdate(db: Db, loc: LocRow, ex: any, rv: GbpReview, events: GbpEventSink, now: Date) {
  const open = ["new", "draft", "failed"].includes(ex.status);
  const external = rv.reply && open;
  await db.query(`update gbp_reviews set rating=$3, comment=$4, author_name=$5, review_updated_at=$6, external_reply=$7, updated_at=$8,
      status=case when $9 then 'replied_externally' else status end where id=$1 and tenant_id=$2`,
    [ex.id, loc.tenant_id, rv.rating, rv.comment, rv.authorName.slice(0, 200), rv.updateTime, rv.reply?.comment ?? null, now, !!external]);
  if (external && ex.conversation_id) {
    await db.query("update conversations set ended_at=$3 where id=$1 and tenant_id=$2", [ex.conversation_id, loc.tenant_id, now]);
    await events.conversationCompleted(loc.tenant_id, ex.conversation_id);
  }
}

async function ingestReview(db: Db, loc: LocRow, productId: string, rv: GbpReview, persona: AgentPersona, llm: LlmClient | null, events: GbpEventSink, provider: GbpProvider, d: GbpDeps, now: Date) {
  const input = { rating: rv.rating, comment: rv.comment, authorName: rv.authorName };
  // Reviews already answered on Google need no draft (and no LLM spend).
  const draft = rv.reply ? null : await draftReviewReply(llm, persona, input);
  const extracted = extractedValues(input, draft ?? { topic: "general", sentiment: rv.rating == null ? "neutral" : rv.rating >= 4 ? "positive" : rv.rating <= 2 ? "negative" : "neutral", needsFollowUp: false });
  const created = await tx(db, async c => {
    const startedAt = rv.createTime ?? now.toISOString();
    const conv = await c.query(`insert into conversations(tenant_id,product_id,channel,agent_id,agent_version,branch_id,direction,provider,provider_ref,status,sentiment,summary,started_at,ended_at,processed_at)
      values ($1,$2,'gbp',$3,(select current_version from agents where id=$3),$4,'inbound',$5,$6,'completed',$7,$8,$9,$10,$11)
      on conflict (provider, provider_ref) do nothing returning id`,
      [loc.tenant_id, productId, loc.agent_id, loc.branch_id, provider.provider === "google" ? "google" : "gbp_mock", `${loc.tenant_id}/${rv.name}`,
        sentimentScore(extracted.sentiment as any), `${rv.rating ?? "?"}★ Google review on ${loc.title}${rv.comment ? `: ${rv.comment.slice(0, 200)}` : " (rating only)"}`,
        startedAt, rv.reply ? now : null, now]);
    const convId = conv.rows[0]?.id as string | undefined;
    if (!convId) return null;
    const turns = [{ role: "user", text: rv.comment || `(${rv.rating ?? "?"}-star rating, no text)`, at: startedAt }, ...(rv.reply ? [{ role: "agent", text: rv.reply.comment, at: rv.reply.updateTime ?? startedAt }] : [])];
    await c.query("insert into transcripts(tenant_id,conversation_id,turns) values ($1,$2,$3) on conflict (conversation_id) do nothing", [loc.tenant_id, convId, JSON.stringify(turns)]);
    await c.query(`insert into extracted_results(tenant_id,conversation_id,agent_id,"values") values ($1,$2,$3,$4) on conflict (conversation_id) do nothing`, [loc.tenant_id, convId, loc.agent_id, JSON.stringify(extracted)]);
    await c.query("insert into conversation_events(tenant_id,conversation_id,type,payload,provider_event_id) values ($1,$2,'gbp.review',$3,$4) on conflict do nothing",
      [loc.tenant_id, convId, JSON.stringify({ review_name: rv.name, rating: rv.rating, update_time: rv.updateTime }), `review:${rv.updateTime ?? rv.createTime ?? "0"}`]);
    const ins = await c.query(`insert into gbp_reviews(tenant_id,location_id,conversation_id,branch_id,review_name,review_id,rating,comment,author_name,review_created_at,review_updated_at,
        external_reply,status,draft_reply,draft_source,topic,sentiment,needs_follow_up,created_at,updated_at)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$19) on conflict (tenant_id, review_name) do nothing returning id`,
      [loc.tenant_id, loc.id, convId, loc.branch_id, rv.name, rv.reviewId.slice(0, 200), rv.rating, rv.comment, rv.authorName.slice(0, 200), rv.createTime, rv.updateTime,
        rv.reply?.comment ?? null, rv.reply ? "replied_externally" : "draft", draft?.reply ?? null, draft?.source ?? null, extracted.topic, extracted.sentiment, extracted.needs_follow_up, now]);
    return ins.rows[0] ? { reviewId: ins.rows[0].id as string, convId } : null;
  });
  if (!created) return { created: false, autoPublished: false };
  await events.reviewReceived(loc.tenant_id, created.convId, {
    conversation_id: created.convId, review_id: created.reviewId, location: { id: loc.id, title: loc.title }, branch_id: loc.branch_id, agent_id: loc.agent_id,
    review: { rating: rv.rating, comment: rv.comment, author: rv.authorName, created_at: rv.createTime }, extracted, status: rv.reply ? "replied_externally" : "draft",
  });
  if (rv.reply) { await events.conversationCompleted(loc.tenant_id, created.convId); return { created: true, autoPublished: false }; }
  let autoPublished = false;
  if (draft && shouldAutoPublish({ autoPublishPositive: loc.auto_publish_positive, rating: rv.rating, draft: draft.reply, needsFollowUp: draft.needsFollowUp })) {
    try { await publishReply(db, loc.tenant_id, created.reviewId, draft.reply, { actorId: null, auto: true }, { ...d, provider }); autoPublished = true; }
    catch (e) { d.log?.({ level: "warn", msg: "gbp auto-publish skipped", review_id: created.reviewId, err: (e as Error).message }); }
  }
  return { created: true, autoPublished };
}

/** Cron: sync every enabled, mapped listing of every entitled tenant whose last sync is older than GBP_SYNC_MINUTES (default 30). */
export async function syncDueLocations(db: Db, d: GbpDeps = {}): Promise<SyncResult & { locations: number }> {
  const env = envOf(d), now = nowOf(d), mins = Math.max(1, Number(env.GBP_SYNC_MINUTES || "30"));
  const total = { fetched: 0, created: 0, updated: 0, autoPublished: 0, errors: 0, locations: 0 };
  const rows: (LocRow & { tenant_id: string })[] = (await db.query(`select l.id, l.tenant_id, l.account_name, l.location_name, l.title, l.branch_id, l.agent_id, l.auto_publish_positive
    from gbp_locations l join gbp_connections c on c.id=l.connection_id and c.tenant_id=l.tenant_id and c.status='active'
    join tenants t on t.id=l.tenant_id and t.status='active'
    where l.enabled and l.agent_id is not null and (l.last_synced_at is null or l.last_synced_at < $1)
    order by l.last_synced_at nulls first limit $2`, [new Date(now.getTime() - mins * 60000), Number(env.GBP_SYNC_BATCH || "10")])).rows;
  const providers = new Map<string, GbpProvider | null>();
  for (const loc of rows) {
    if (!providers.has(loc.tenant_id)) {
      const gate = await loadGate(db, loc.tenant_id, env, now);
      providers.set(loc.tenant_id, gate.ok ? await providerFor(db, loc.tenant_id, d).catch(() => null) : null);
    }
    const p = providers.get(loc.tenant_id);
    if (!p) continue;
    try {
      const r = await syncLocation(db, loc, p, d);
      total.locations++; total.fetched += r.fetched; total.created += r.created; total.updated += r.updated; total.autoPublished += r.autoPublished; total.errors += r.errors;
    } catch (e) { total.errors++; providers.set(loc.tenant_id, null); d.log?.({ level: "warn", msg: "gbp sync stopped for tenant", tenant_id: loc.tenant_id, err: (e as Error).message }); }
    await db.query("update gbp_connections set last_sync_at=$2 where tenant_id=$1", [loc.tenant_id, now]);
  }
  return total;
}

/** "Sync now" button: the caller's tenant only, all enabled listings in their branch scope. */
export async function syncTenantNow(db: Db, ctx: GbpCtx, d: GbpDeps = {}): Promise<SyncResult> {
  assertCanEdit(ctx);
  await requireGate(db, ctx.tenantId, envOf(d), nowOf(d));
  const p = await providerFor(db, ctx.tenantId, d);
  const restricted = ctx.branchIds && ctx.branchIds.length ? [...ctx.branchIds] : null;
  const locs: LocRow[] = (await db.query(`select id, tenant_id, account_name, location_name, title, branch_id, agent_id, auto_publish_positive from gbp_locations
    where tenant_id=$1 and enabled and agent_id is not null and ($2::uuid[] is null or branch_id = any($2::uuid[]))`, [ctx.tenantId, restricted])).rows;
  const t: SyncResult = { fetched: 0, created: 0, updated: 0, autoPublished: 0, errors: 0 };
  for (const l of locs) {
    let r: SyncResult;
    try { r = await syncLocation(db, l, p, d); } catch (e) { if (e instanceof GbpAuthRevokedError) throw new UserError(e.message); throw e; }
    t.fetched += r.fetched; t.created += r.created; t.updated += r.updated; t.autoPublished += r.autoPublished; t.errors += r.errors; }
  await db.query("update gbp_connections set last_sync_at=$2 where tenant_id=$1", [ctx.tenantId, nowOf(d)]);
  return t;
}

// ===================================================================== reviews: queue, edit, approve, publish
export interface ReviewRow { id: string; location_id: string; location_title: string; branch_id: string | null; branch_name: string | null; conversation_id: string | null; rating: number | null; comment: string; author_name: string; review_created_at: Date | null; status: string; draft_reply: string | null; draft_source: string | null; draft_edited: boolean; topic: string | null; sentiment: string | null; needs_follow_up: boolean; external_reply: string | null; published_reply: string | null; published_at: Date | null; publish_error: string | null; auto_published: boolean; approved_by: string | null }
export interface ReviewFilter { locationId?: string; rating?: number; status?: string; page?: number; pageSize?: number }
export const REVIEW_STATUSES = ["pending", "draft", "published", "failed", "replied_externally", "skipped"] as const;

function reviewScope(ctx: Pick<GbpCtx, "tenantId" | "branchIds">, f: ReviewFilter, params: unknown[]): string {
  params.push(ctx.tenantId);
  const w = [`r.tenant_id=$${params.length}`];
  if (ctx.branchIds && ctx.branchIds.length) { params.push([...ctx.branchIds]); w.push(`coalesce(r.branch_id, l.branch_id) = any($${params.length}::uuid[])`); }
  if (f.locationId && isUuid(f.locationId)) { params.push(f.locationId); w.push(`r.location_id=$${params.length}`); }
  if (f.rating && f.rating >= 1 && f.rating <= 5) { params.push(Math.floor(f.rating)); w.push(`r.rating=$${params.length}`); }
  if (f.status === "pending") w.push("r.status in ('new','draft','failed')");
  else if (f.status && (REVIEW_STATUSES as readonly string[]).includes(f.status)) { params.push(f.status); w.push(`r.status=$${params.length}`); }
  return w.join(" and ");
}
const REVIEW_COLS = `r.id, r.location_id, l.title as location_title, coalesce(r.branch_id, l.branch_id) as branch_id, b.name as branch_name, r.conversation_id, r.rating, r.comment, r.author_name,
  r.review_created_at, r.status, r.draft_reply, r.draft_source, r.draft_edited, r.topic, r.sentiment, r.needs_follow_up, r.external_reply, r.published_reply, r.published_at, r.publish_error, r.auto_published, r.approved_by`;

export async function listReviews(q: Q, ctx: Pick<GbpCtx, "tenantId" | "branchIds">, f: ReviewFilter = {}): Promise<{ rows: ReviewRow[]; total: number }> {
  const params: unknown[] = [];
  const where = reviewScope(ctx, f, params);
  const size = Math.min(100, Math.max(1, f.pageSize ?? 25)), page = Math.max(1, f.page ?? 1);
  const total = (await q.query(`select count(*)::int n from gbp_reviews r join gbp_locations l on l.id=r.location_id where ${where}`, params)).rows[0].n;
  const rows = (await q.query(`select ${REVIEW_COLS} from gbp_reviews r join gbp_locations l on l.id=r.location_id left join branches b on b.id=coalesce(r.branch_id, l.branch_id)
    where ${where} order by (r.status in ('new','draft','failed')) desc, r.review_created_at desc nulls last limit ${size} offset ${(page - 1) * size}`, params)).rows;
  return { rows, total };
}

async function loadReviewForWrite(q: Q, ctx: GbpCtx, id: string, lock = false): Promise<any> {
  if (!isUuid(id)) throw new UserError("That review was not found.");
  const r = (await q.query(`select r.*, coalesce(r.branch_id, l.branch_id) as scope_branch, l.account_name, l.location_name, l.agent_id as loc_agent_id from gbp_reviews r join gbp_locations l on l.id=r.location_id
    where r.id=$1 and r.tenant_id=$2${lock ? " for update of r" : ""}`, [id, ctx.tenantId])).rows[0];
  if (!r || !branchOk(ctx.branchIds, r.scope_branch)) throw new UserError("That review was not found.");
  return r;
}

/** Save an edited draft (admin/agent manager). Audited with the before/after text. */
export async function editDraft(db: Db, ctx: GbpCtx, id: string, text: string): Promise<void> {
  assertCanEdit(ctx);
  const reply = cleanReply(text);
  const r = await loadReviewForWrite(db, ctx, id);
  if (!["new", "draft", "failed"].includes(r.status)) throw new UserError("This review is already answered.");
  await db.query("update gbp_reviews set draft_reply=$3, draft_edited=true, draft_source='human', status='draft', updated_at=now() where id=$1 and tenant_id=$2", [id, ctx.tenantId, reply]);
  await audit(db, ctx.tenantId, ctx.userId, "gbp.reply.edit", "gbp_review", id, { before: r.draft_reply, after: reply });
}

export async function regenerateDraft(db: Db, ctx: GbpCtx, id: string, d: GbpDeps = {}): Promise<void> {
  assertCanEdit(ctx);
  const r = await loadReviewForWrite(db, ctx, id);
  if (!["new", "draft", "failed"].includes(r.status)) throw new UserError("This review is already answered.");
  const agentId = r.loc_agent_id ?? (r.conversation_id ? (await db.query("select agent_id from conversations where id=$1 and tenant_id=$2", [r.conversation_id, ctx.tenantId])).rows[0]?.agent_id : null);
  if (!agentId) throw new UserError("Pick an agent for this listing first (Settings → Integrations).");
  const draft = await draftReviewReply(llmOf(d), await loadPersona(db, ctx.tenantId, agentId), { rating: r.rating, comment: r.comment, authorName: r.author_name });
  await db.query("update gbp_reviews set draft_reply=$3, draft_source=$4, draft_edited=false, topic=$5, sentiment=$6, needs_follow_up=$7, status='draft', updated_at=now() where id=$1 and tenant_id=$2",
    [id, ctx.tenantId, draft.reply, draft.source, draft.topic, draft.sentiment, draft.needsFollowUp]);
  await audit(db, ctx.tenantId, ctx.userId, "gbp.reply.regenerate", "gbp_review", id, { source: draft.source });
}

export async function skipReview(db: Db, ctx: GbpCtx, id: string, d: GbpDeps = {}): Promise<void> {
  assertCanApprove(ctx);
  const r = await loadReviewForWrite(db, ctx, id);
  if (!["new", "draft", "failed"].includes(r.status)) throw new UserError("This review is already answered.");
  await db.query("update gbp_reviews set status='skipped', updated_at=now() where id=$1 and tenant_id=$2", [id, ctx.tenantId]);
  if (r.conversation_id) { await db.query("update conversations set ended_at=now() where id=$1 and tenant_id=$2", [r.conversation_id, ctx.tenantId]); await (d.events ?? NOOP_EVENTS).conversationCompleted(ctx.tenantId, r.conversation_id); }
  await audit(db, ctx.tenantId, ctx.userId, "gbp.reply.skip", "gbp_review", id);
}

/**
 * Approve and publish (admin/agent manager only; viewers never). If `text` differs from the stored draft it is saved as an edit first
 * (audited). Then the reply is sent to Google, metered, and conversation.completed is emitted.
 */
export async function approveReply(db: Db, ctx: GbpCtx, id: string, text: string | undefined, d: GbpDeps = {}): Promise<void> {
  assertCanApprove(ctx);
  await requireGate(db, ctx.tenantId, envOf(d), nowOf(d));
  const r = await loadReviewForWrite(db, ctx, id);
  if (!["new", "draft", "failed"].includes(r.status)) throw new UserError("This review is already answered.");
  const reply = cleanReply(text ?? r.draft_reply);
  if (reply !== (r.draft_reply ?? "").trim()) {
    await db.query("update gbp_reviews set draft_reply=$3, draft_edited=true, draft_source='human', updated_at=now() where id=$1 and tenant_id=$2", [id, ctx.tenantId, reply]);
    await audit(db, ctx.tenantId, ctx.userId, "gbp.reply.edit", "gbp_review", id, { before: r.draft_reply, after: reply });
  }
  await audit(db, ctx.tenantId, ctx.userId, "gbp.reply.approve", "gbp_review", id, { rating: r.rating, chars: reply.length });
  await publishReply(db, ctx.tenantId, id, reply, { actorId: ctx.userId, auto: false }, d);
}

async function walletState(q: Q, tenantId: string, productId: string) {
  const w = (await q.query("select balance_paise, credit_limit_paise from wallets where tenant_id=$1", [tenantId])).rows[0];
  const e = (await q.query("select bundled_remaining from entitlements where tenant_id=$1 and product_id=$2", [tenantId, productId])).rows[0];
  const rc = (await q.query("select rate_paise from rate_cards where product_id=$2 and (tenant_id=$1 or tenant_id is null) order by (tenant_id is not null) desc limit 1", [tenantId, productId])).rows[0];
  return { wallet: { balancePaise: Number(w?.balance_paise ?? 0), creditLimitPaise: Number(w?.credit_limit_paise ?? 0) }, bundled: Number(e?.bundled_remaining ?? 0), ratePaise: rc ? Number(rc.rate_paise) : DEFAULT_GBP_RATE_PAISE };
}
const NO_FUNDS = "Your wallet balance is too low to publish. Top up in Billing, then approve again.";

/** Send a reply to Google and record it: status, transcript turn, usage (1 unit, idempotent per conversation), audit, event. */
export async function publishReply(db: Db, tenantId: string, reviewId: string, reply: string, by: { actorId: string | null; auto: boolean }, d: GbpDeps = {}): Promise<void> {
  const now = nowOf(d), productId = await gbpProductId(db);
  const r = (await db.query(`select r.id, r.review_name, r.status, r.conversation_id from gbp_reviews r where r.id=$1 and r.tenant_id=$2`, [reviewId, tenantId])).rows[0];
  if (!r) throw new UserError("That review was not found.");
  if (!["new", "draft", "failed"].includes(r.status)) throw new UserError("This review is already answered.");
  const ws = await walletState(db, tenantId, productId);
  if (!canAffordUnit(ws.wallet, ws.bundled, ws.ratePaise)) throw new UserError(NO_FUNDS);
  const provider = await providerFor(db, tenantId, d);
  try { await provider.updateReply(r.review_name, reply); }
  catch (e) {
    const msg = String((e as Error).message).slice(0, 300);
    await db.query("update gbp_reviews set status='failed', publish_error=$3, updated_at=$4 where id=$1 and tenant_id=$2", [reviewId, tenantId, msg, now]);
    await audit(db, tenantId, by.actorId, "gbp.reply.publish_failed", "gbp_review", reviewId, { error: msg, auto: by.auto });
    throw new UserError(`Google did not accept the reply: ${msg}`);
  }
  await tx(db, async c => {
    const u = await c.query(`update gbp_reviews set status='published', published_reply=$3, published_at=$4, publish_error=null, approved_by=$5, approved_at=$4, auto_published=$6, updated_at=$4
      where id=$1 and tenant_id=$2 and status in ('new','draft','failed')`, [reviewId, tenantId, reply, now, by.actorId, by.auto]);
    if (!u.rowCount) return;   // a concurrent approval already recorded it
    if (r.conversation_id) {
      await c.query("update conversations set ended_at=$3 where id=$1 and tenant_id=$2", [r.conversation_id, tenantId, now]);
      await c.query("update transcripts set turns = turns || $3::jsonb where conversation_id=$1 and tenant_id=$2", [r.conversation_id, tenantId, JSON.stringify([{ role: "agent", text: reply, at: now.toISOString() }])]);
    }
    await meterUnits(c, { tenantId, productId, conversationId: r.conversation_id ?? null, unit: "conversation", units: 1, provider: provider.provider === "google" ? "google" : "gbp_mock",
      refType: "gbp_reply", refId: reviewId, fallbackRatePaise: DEFAULT_GBP_RATE_PAISE });
    await audit(c, tenantId, by.actorId, "gbp.reply.publish", "gbp_review", reviewId, { auto: by.auto, chars: reply.length });
  });
  if (r.conversation_id) await (d.events ?? NOOP_EVENTS).conversationCompleted(tenantId, r.conversation_id);
}

// ===================================================================== posts
export interface PostRow { id: string; location_id: string; location_title: string; branch_id: string | null; topic_type: PostTopic; brief: string | null; summary: string; event_title: string | null; event_start: Date | null; event_end: Date | null; offer_coupon: string | null; offer_terms: string | null; offer_url: string | null; cta_type: CtaType | null; cta_url: string | null; status: string; publish_at: Date | null; published_at: Date | null; publish_error: string | null; created_at: Date; approved_by: string | null }
export interface PostInput {
  locationId: string; topicType: PostTopic; brief?: string; summary?: string; eventTitle?: string; eventStart?: Date | null; eventEnd?: Date | null;
  offerCoupon?: string; offerTerms?: string; offerUrl?: string; ctaType?: string; ctaUrl?: string;
}
const TOPICS: PostTopic[] = ["STANDARD", "EVENT", "OFFER"];
const CTAS: CtaType[] = ["BOOK", "ORDER", "SHOP", "LEARN_MORE", "SIGN_UP", "CALL"];

async function loadLocationForWrite(q: Q, ctx: GbpCtx, id: string) {
  if (!isUuid(id)) throw new UserError("Choose a listing.");
  const l = (await q.query("select id, branch_id, agent_id, title from gbp_locations where id=$1 and tenant_id=$2", [id, ctx.tenantId])).rows[0];
  if (!l || !branchOk(ctx.branchIds, l.branch_id)) throw new UserError("That listing was not found.");
  return l;
}

function cleanPostFields(p: Omit<PostInput, "locationId" | "brief">, summary: string) {
  const topic = TOPICS.includes(p.topicType) ? p.topicType : "STANDARD";
  const ctaType = p.ctaType && CTAS.includes(p.ctaType as CtaType) ? p.ctaType as CtaType : null;
  const ctaUrl = ctaType && ctaType !== "CALL" ? cleanHttpsUrl(p.ctaUrl, "The button link") : null;
  if (ctaType && ctaType !== "CALL" && !ctaUrl) throw new UserError("Add the web address the button should open.");
  let eventTitle: string | null = null, eventStart: Date | null = null, eventEnd: Date | null = null;
  if (topic !== "STANDARD") {
    eventTitle = String(p.eventTitle ?? "").trim().slice(0, 58) || null;
    eventStart = p.eventStart ?? null; eventEnd = p.eventEnd ?? null;
    if (!eventTitle) throw new UserError(`${topic === "EVENT" ? "Event" : "Offer"} posts need a title.`);
    if (!eventStart || !eventEnd || isNaN(eventStart.getTime()) || isNaN(eventEnd.getTime())) throw new UserError("Set a start and end date and time.");
    if (eventEnd <= eventStart) throw new UserError("The end must be after the start.");
  }
  return { topic, summary: cleanPostSummary(summary), ctaType, ctaUrl, eventTitle, eventStart, eventEnd,
    offerCoupon: topic === "OFFER" ? String(p.offerCoupon ?? "").trim().slice(0, 58) || null : null,
    offerTerms: topic === "OFFER" ? String(p.offerTerms ?? "").trim().slice(0, 1000) || null : null,
    offerUrl: topic === "OFFER" ? cleanHttpsUrl(p.offerUrl, "The offer link") : null };
}

/** Compose a post: if no text is given, the listing's agent drafts it from the brief. Always starts as a draft awaiting approval. */
export async function createPost(db: Db, ctx: GbpCtx, p: PostInput, d: GbpDeps = {}): Promise<string> {
  assertCanEdit(ctx);
  await requireGate(db, ctx.tenantId, envOf(d), nowOf(d));
  const loc = await loadLocationForWrite(db, ctx, p.locationId);
  let summary = String(p.summary ?? "").trim(), eventTitle = p.eventTitle, ctaType = p.ctaType;
  const brief = String(p.brief ?? "").trim().slice(0, 2000);
  if (!summary) {
    if (!brief) throw new UserError("Write a short brief (what the post is about) or the post text.");
    if (!loc.agent_id) throw new UserError("Pick an agent for this listing first (Settings → Integrations), or write the text yourself.");
    const dr = await draftPost(llmOf(d), await loadPersona(db, ctx.tenantId, loc.agent_id), { topicType: p.topicType, brief, eventTitle: p.eventTitle });
    summary = dr.summary; eventTitle = eventTitle || dr.eventTitle; ctaType = ctaType || (dr.ctaType === "CALL" ? "CALL" : ctaType);
  }
  const f = cleanPostFields({ ...p, eventTitle, ctaType }, summary);
  const r = await db.query(`insert into gbp_posts(tenant_id,location_id,branch_id,topic_type,brief,summary,event_title,event_start,event_end,offer_coupon,offer_terms,offer_url,cta_type,cta_url,status,created_by)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'draft',$15) returning id`,
    [ctx.tenantId, loc.id, loc.branch_id, f.topic, brief || null, f.summary, f.eventTitle, f.eventStart, f.eventEnd, f.offerCoupon, f.offerTerms, f.offerUrl, f.ctaType, f.ctaUrl, ctx.userId]);
  await audit(db, ctx.tenantId, ctx.userId, "gbp.post.create", "gbp_post", r.rows[0].id, { topic: f.topic, location_id: loc.id, ai: !p.summary });
  return r.rows[0].id;
}

async function loadPostForWrite(q: Q, ctx: GbpCtx, id: string, lock = false) {
  if (!isUuid(id)) throw new UserError("That post was not found.");
  const p = (await q.query(`select p.*, coalesce(p.branch_id, l.branch_id) as scope_branch from gbp_posts p join gbp_locations l on l.id=p.location_id where p.id=$1 and p.tenant_id=$2${lock ? " for update of p" : ""}`, [id, ctx.tenantId])).rows[0];
  if (!p || !branchOk(ctx.branchIds, p.scope_branch)) throw new UserError("That post was not found.");
  return p;
}

export async function updatePost(db: Db, ctx: GbpCtx, id: string, p: Omit<PostInput, "locationId" | "brief">): Promise<void> {
  assertCanEdit(ctx);
  const cur = await loadPostForWrite(db, ctx, id);
  if (!["draft", "failed"].includes(cur.status)) throw new UserError("Only drafts can be edited. Cancel the approval first.");
  const f = cleanPostFields(p, String(p.summary ?? ""));
  await db.query(`update gbp_posts set topic_type=$3, summary=$4, event_title=$5, event_start=$6, event_end=$7, offer_coupon=$8, offer_terms=$9, offer_url=$10, cta_type=$11, cta_url=$12, status='draft', updated_at=now()
    where id=$1 and tenant_id=$2`, [id, ctx.tenantId, f.topic, f.summary, f.eventTitle, f.eventStart, f.eventEnd, f.offerCoupon, f.offerTerms, f.offerUrl, f.ctaType, f.ctaUrl]);
  await audit(db, ctx.tenantId, ctx.userId, "gbp.post.edit", "gbp_post", id, { before: cur.summary, after: f.summary });
}

/** Approve (admin/agent manager). publishAt null/past = publish now; future = the cron tick publishes it then. */
export async function approvePost(db: Db, ctx: GbpCtx, id: string, publishAt: Date | null, d: GbpDeps = {}): Promise<"published" | "scheduled"> {
  assertCanApprove(ctx);
  const now = nowOf(d);
  await requireGate(db, ctx.tenantId, envOf(d), now);
  const cur = await loadPostForWrite(db, ctx, id);
  if (!["draft", "failed"].includes(cur.status)) throw new UserError("This post is not waiting for approval.");
  if (publishAt && isNaN(publishAt.getTime())) throw new UserError("That publish time is not valid.");
  if (publishAt && publishAt.getTime() > now.getTime() + 365 * 86400000) throw new UserError("Schedule within the next year.");
  const when = publishAt && publishAt > now ? publishAt : null;
  await db.query("update gbp_posts set status='approved', approved_by=$3, approved_at=$4, publish_at=$5, publish_error=null, attempts=0, updated_at=$4 where id=$1 and tenant_id=$2", [id, ctx.tenantId, ctx.userId, now, when]);
  await audit(db, ctx.tenantId, ctx.userId, "gbp.post.approve", "gbp_post", id, { publish_at: when });
  if (when) return "scheduled";
  await publishPost(db, ctx.tenantId, id, d, true);
  const after = (await db.query("select status, publish_error from gbp_posts where id=$1 and tenant_id=$2", [id, ctx.tenantId])).rows[0];
  if (after?.status !== "published") throw new UserError(after?.publish_error ? `Google did not accept the post: ${after.publish_error}` : "The post could not be published yet; it will be retried.");
  return "published";
}

export async function cancelPost(db: Db, ctx: GbpCtx, id: string): Promise<void> {
  assertCanEdit(ctx);
  const cur = await loadPostForWrite(db, ctx, id);
  if (!["draft", "approved", "failed"].includes(cur.status)) throw new UserError("This post can no longer be cancelled.");
  await db.query("update gbp_posts set status='cancelled', updated_at=now() where id=$1 and tenant_id=$2", [id, ctx.tenantId]);
  await audit(db, ctx.tenantId, ctx.userId, "gbp.post.cancel", "gbp_post", id);
}

const POST_RETRY_MIN = [10, 60];
/**
 * Publish one approved post (row-locked so two ticks cannot publish it twice), meter it once (usage_record_id), emit gbp.post.published.
 * Failures retry after 10 min and 1 h, then the post is marked failed.
 */
export async function publishPost(db: Db, tenantId: string, postId: string, d: GbpDeps = {}, immediate = false): Promise<boolean> {
  const now = nowOf(d), productId = await gbpProductId(db);
  const c = await db.connect();
  let published = false, data: Record<string, unknown> | null = null;
  try {
    await c.query("begin");
    const p = (await c.query(`select p.*, l.account_name, l.location_name, l.title as location_title from gbp_posts p join gbp_locations l on l.id=p.location_id
      where p.id=$1 and p.tenant_id=$2 and p.status='approved' and (p.publish_at is null or p.publish_at <= $3) for update of p skip locked`, [postId, tenantId, now])).rows[0];
    if (!p) { await c.query("rollback"); return false; }
    const fail = async (msg: string, final: boolean) => {
      const attempts = p.attempts + 1, giveUp = final || attempts > POST_RETRY_MIN.length;
      await c.query("update gbp_posts set attempts=$3, publish_error=$4, status=$5, publish_at=$6, updated_at=$7 where id=$1 and tenant_id=$2",
        [postId, tenantId, attempts, msg.slice(0, 300), giveUp ? "failed" : "approved", giveUp ? p.publish_at : new Date(now.getTime() + POST_RETRY_MIN[attempts - 1]! * 60000), now]);
      await audit(c, tenantId, null, "gbp.post.publish_failed", "gbp_post", postId, { error: msg.slice(0, 300), attempts, final: giveUp });
    };
    const ws = await walletState(c, tenantId, productId);
    const gate = await loadGate(c, tenantId, envOf(d), now);
    if (!gate.ok) await fail("Google Business Profile plan is not active.", true);
    else if (!canAffordUnit(ws.wallet, ws.bundled, ws.ratePaise)) await fail(NO_FUNDS, immediate);
    else {
      const input: GbpPostInput = { topicType: p.topic_type, summary: p.summary,
        ...(p.cta_type ? { callToAction: { actionType: p.cta_type, url: p.cta_url ?? undefined } } : {}),
        ...(p.topic_type !== "STANDARD" && p.event_start && p.event_end ? { event: { title: p.event_title ?? "", start: new Date(p.event_start), end: new Date(p.event_end) } } : {}),
        ...(p.topic_type === "OFFER" ? { offer: { couponCode: p.offer_coupon ?? undefined, termsConditions: p.offer_terms ?? undefined, redeemOnlineUrl: p.offer_url ?? undefined } } : {}) };
      try {
        const provider = await providerFor(db, tenantId, d);
        const out = await provider.createPost(p.account_name, p.location_name, input);
        await c.query("update gbp_posts set status='published', provider_post_name=$3, published_at=$4, publish_error=null, attempts=attempts+1, updated_at=$4 where id=$1 and tenant_id=$2", [postId, tenantId, out.name || null, now]);
        if (!p.usage_record_id) {
          const m = await meterUnits(c, { tenantId, productId, conversationId: null, unit: "message", units: 1, provider: provider.provider === "google" ? "google" : "gbp_mock",
            refType: "gbp_post", refId: postId, fallbackRatePaise: DEFAULT_GBP_RATE_PAISE });
          await c.query("update gbp_posts set usage_record_id=$3 where id=$1 and tenant_id=$2", [postId, tenantId, m.usageRecordId]);
        }
        await audit(c, tenantId, p.approved_by, "gbp.post.publish", "gbp_post", postId, { provider_post: out.name, search_url: out.searchUrl ?? null });
        published = true;
        data = { post_id: postId, location: { id: p.location_id, title: p.location_title }, branch_id: p.branch_id, topic_type: p.topic_type, summary: p.summary, published_at: now.toISOString(), url: out.searchUrl ?? null };
      } catch (e) {
        if (e instanceof GbpAuthRevokedError) await fail(e.message, true);
        else await fail(String((e as Error).message), false);
      }
    }
    await c.query("commit");
  } catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }
  if (published && data) await (d.events ?? NOOP_EVENTS).postPublished(tenantId, postId, data);
  return published;
}

/** Cron: publish approved posts that are due. */
export async function publishDuePosts(db: Db, d: GbpDeps = {}): Promise<{ published: number; attempted: number }> {
  const now = nowOf(d);
  const rows = (await db.query(`select id, tenant_id from gbp_posts where status='approved' and (publish_at is null or publish_at <= $1) order by publish_at nulls first limit 20`, [now])).rows;
  let published = 0;
  for (const r of rows) { try { if (await publishPost(db, r.tenant_id, r.id, d)) published++; } catch (e) { d.log?.({ level: "warn", msg: "gbp post publish failed", post_id: r.id, err: (e as Error).message }); } }
  return { published, attempted: rows.length };
}

export async function listPosts(q: Q, ctx: Pick<GbpCtx, "tenantId" | "branchIds">, f: { locationId?: string; status?: string } = {}): Promise<PostRow[]> {
  const params: unknown[] = [ctx.tenantId]; const w = ["p.tenant_id=$1"];
  if (ctx.branchIds && ctx.branchIds.length) { params.push([...ctx.branchIds]); w.push(`coalesce(p.branch_id, l.branch_id) = any($${params.length}::uuid[])`); }
  if (f.locationId && isUuid(f.locationId)) { params.push(f.locationId); w.push(`p.location_id=$${params.length}`); }
  if (f.status && ["draft", "approved", "published", "failed", "cancelled"].includes(f.status)) { params.push(f.status); w.push(`p.status=$${params.length}`); }
  return (await q.query(`select p.id, p.location_id, l.title as location_title, coalesce(p.branch_id, l.branch_id) as branch_id, p.topic_type, p.brief, p.summary, p.event_title, p.event_start, p.event_end,
      p.offer_coupon, p.offer_terms, p.offer_url, p.cta_type, p.cta_url, p.status, p.publish_at, p.published_at, p.publish_error, p.created_at, p.approved_by
    from gbp_posts p join gbp_locations l on l.id=p.location_id where ${w.join(" and ")} order by p.created_at desc limit 100`, params)).rows;
}

/** One combined cron step: publish due posts, then sync due listings. Never throws (GBP problems must not stop calling). */
export async function runGbpTick(db: Db, d: GbpDeps = {}): Promise<{ gbpReviewsCreated: number; gbpAutoPublished: number; gbpPostsPublished: number; gbpErrors: number }> {
  const env = envOf(d);
  const out = { gbpReviewsCreated: 0, gbpAutoPublished: 0, gbpPostsPublished: 0, gbpErrors: 0 };
  try {
    const launched = (await db.query("select launched from products where slug='gbp'")).rows[0]?.launched;
    if (!launched && (env.GBP_ENABLED ?? "").toLowerCase() !== "on") return out;
    const p = await publishDuePosts(db, d); out.gbpPostsPublished = p.published;
    const s = await syncDueLocations(db, d); out.gbpReviewsCreated = s.created; out.gbpAutoPublished = s.autoPublished; out.gbpErrors = s.errors;
  } catch (e) { out.gbpErrors++; d.log?.({ level: "error", msg: "gbp tick failed", err: (e as Error).message }); }
  return out;
}
