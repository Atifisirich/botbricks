import type { Pool, PoolClient } from "pg";
import { signedHeaders } from "@botbricks/channels";
import { checkDeliveryTarget, type HostResolver, dnsResolve } from "./ssrf";

type Q = Pool | PoolClient;
export type WebhookEventType = "conversation.completed" | "campaign.completed" | "gbp.review.received" | "gbp.post.published";

/** Seconds-ish backoff after attempt n (1-based): 1m, 5m, 30m, 2h, 6h, 24h; the 7th failure is final. */
export const BACKOFF_MINUTES = [1, 5, 30, 120, 360, 1440];
export const MAX_ATTEMPTS = BACKOFF_MINUTES.length + 1;
export const SIGNATURE_NOTE = "x-botbricks-signature: sha256=HMAC_SHA256(secret, `${x-botbricks-timestamp}.${rawBody}`)";

/**
 * Queue an event for every enabled webhook of the tenant subscribed to it. Idempotent: (webhook, event, eventId) is unique,
 * so re-processing the same conversation never produces a second delivery.
 */
export async function enqueueWebhookEvent(db: Q, tenantId: string, event: WebhookEventType, eventId: string, data: Record<string, unknown>, now = new Date()): Promise<number> {
  const payload = { id: `${event}:${eventId}`, type: event, created_at: now.toISOString(), tenant_id: tenantId, data };
  const r = await db.query(`insert into webhook_deliveries(tenant_id,webhook_id,event,event_id,payload,next_attempt_at)
    select w.tenant_id, w.id, $2, $3, $4, $5 from webhooks w where w.tenant_id=$1 and w.enabled and $2 = any(w.events)
    on conflict (webhook_id, event, event_id) do nothing`, [tenantId, event, eventId, JSON.stringify(payload), now]);
  return r.rowCount ?? 0;
}

export async function conversationEventData(db: Q, tenantId: string, conversationId: string): Promise<Record<string, unknown> | null> {
  const c = (await db.query(`select v.id, v.agent_id, v.campaign_id, v.direction, v.status, v.outcome, v.sentiment, v.summary, v.duration_sec, v.started_at, v.ended_at,
      ct.name as contact_name, ct.phone as contact_phone, e."values" as extracted
    from conversations v left join contacts ct on ct.id=v.contact_id left join extracted_results e on e.conversation_id=v.id
    where v.id=$1 and v.tenant_id=$2`, [conversationId, tenantId])).rows[0];
  if (!c) return null;
  return { conversation_id: c.id, agent_id: c.agent_id, campaign_id: c.campaign_id, direction: c.direction, status: c.status, outcome: c.outcome,
    sentiment: c.sentiment === null ? null : Number(c.sentiment), summary: c.summary, duration_sec: c.duration_sec, started_at: c.started_at, ended_at: c.ended_at,
    contact: c.contact_phone ? { name: c.contact_name, phone: c.contact_phone } : null, extracted: c.extracted ?? {} };
}

export async function campaignEventData(db: Q, tenantId: string, campaignId: string): Promise<Record<string, unknown>> {
  const c = (await db.query("select id, name, agent_id from campaigns where id=$1 and tenant_id=$2", [campaignId, tenantId])).rows[0];
  const s = (await db.query(`select count(*)::int total, count(*) filter (where status='done')::int done, count(*) filter (where status='skipped_dnc')::int skipped_dnc
    from campaign_contacts where campaign_id=$1 and tenant_id=$2`, [campaignId, tenantId])).rows[0];
  const calls = (await db.query("select count(*)::int placed, count(*) filter (where status='completed')::int answered from conversations where campaign_id=$1 and tenant_id=$2", [campaignId, tenantId])).rows[0];
  return { campaign_id: campaignId, name: c?.name ?? null, agent_id: c?.agent_id ?? null, contacts: s.total, contacts_done: s.done, contacts_skipped_dnc: s.skipped_dnc, calls_placed: calls.placed, calls_answered: calls.answered };
}

export interface DeliverOpts { now?: Date; limit?: number; fetchImpl?: typeof fetch; resolveHost?: HostResolver; timeoutMs?: number; log?: (o: Record<string, unknown>) => void }
export interface DeliverResult { attempted: number; delivered: number; retried: number; failed: number }

/**
 * Deliver due webhook events. Safe to run concurrently (rows are leased with FOR UPDATE SKIP LOCKED + a 2-minute lease) and
 * after crashes (a leased row simply becomes due again). SSRF: URL re-validated and every resolved IP must be public at delivery time;
 * redirects are never followed. (A DNS answer can still change between our lookup and fetch's own lookup: residual rebinding risk, documented.)
 */
export async function deliverDueWebhooks(pool: Pool, o: DeliverOpts = {}): Promise<DeliverResult> {
  const now = o.now ?? new Date(), res: DeliverResult = { attempted: 0, delivered: 0, retried: 0, failed: 0 };
  const f = o.fetchImpl ?? fetch, resolveHost = o.resolveHost ?? dnsResolve, log = o.log ?? (() => {});
  const client = await pool.connect(); let rows: any[] = [];
  try {
    await client.query("begin");
    rows = (await client.query(`select d.id, d.tenant_id, d.event, d.payload, d.attempts, w.url, w.secret, w.enabled
      from webhook_deliveries d join webhooks w on w.id=d.webhook_id and w.tenant_id=d.tenant_id
      where d.status='pending' and d.next_attempt_at<=$1 order by d.next_attempt_at limit $2 for update of d skip locked`, [now, o.limit ?? 25])).rows;
    if (rows.length) await client.query("update webhook_deliveries set next_attempt_at=$2 where id = any($1)", [rows.map(r => r.id), new Date(now.getTime() + 2 * 60000)]);
    await client.query("commit");
  } catch (e) { await client.query("rollback").catch(() => {}); throw e; } finally { client.release(); }

  for (const r of rows) {
    res.attempted++;
    const attempt = r.attempts + 1;
    let status: number | null = null, error: string | null = null;
    if (!r.enabled) { error = "webhook disabled"; }
    else {
      const bad = await checkDeliveryTarget(r.url, resolveHost);
      if (bad) error = `blocked: ${bad}`;
      else {
        const body = JSON.stringify(r.payload);
        try {
          const resp = await f(r.url, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(o.timeoutMs ?? 10000),
            headers: { ...signedHeaders(r.secret, body, r.payload.id, now), "x-botbricks-event": r.event, "x-botbricks-delivery": r.id, "user-agent": "BotBricks-Webhooks/1" }, body });
          status = resp.status;
          if (resp.status < 200 || resp.status >= 300) error = `HTTP ${resp.status}`;
        } catch (e) { error = (e as Error).name === "TimeoutError" ? "timed out" : `request failed: ${(e as Error).message}`.slice(0, 200); }
      }
    }
    if (!error) {
      await pool.query("update webhook_deliveries set status='delivered', attempts=$2, last_status_code=$3, last_error=null, delivered_at=$4 where id=$1", [r.id, attempt, status, now]);
      res.delivered++;
    } else if (attempt >= MAX_ATTEMPTS || error.startsWith("blocked:")) {
      await pool.query("update webhook_deliveries set status='failed', attempts=$2, last_status_code=$3, last_error=$4 where id=$1", [r.id, attempt, status, error]);
      res.failed++; log({ level: "warn", msg: "webhook delivery gave up", delivery_id: r.id, tenant_id: r.tenant_id, err: error });
    } else {
      const next = new Date(now.getTime() + BACKOFF_MINUTES[Math.min(attempt, BACKOFF_MINUTES.length) - 1]! * 60000);
      await pool.query("update webhook_deliveries set attempts=$2, last_status_code=$3, last_error=$4, next_attempt_at=$5 where id=$1", [r.id, attempt, status, error, next]);
      res.retried++;
    }
  }
  return res;
}
