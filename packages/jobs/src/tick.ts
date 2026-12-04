import type { Pool } from "pg";
import { MockVoiceProvider, type ConversationResult, type VoiceProvider } from "@botbricks/channels";
import { dispatchTick, type DispatchOpts } from "./dispatch";
import { gbpTick } from "./gbp";
import { completeCampaignIfDone, ingestVoiceEvent } from "./ingest";
import { campaignEventData, conversationEventData, deliverDueWebhooks, enqueueWebhookEvent } from "./outbound";
import { processResult } from "./postcall";
import { loadAgentSnapshot } from "./snapshot";
import { runWhatsAppTick, type WhatsAppTickResult } from "./whatsapp";
import { emitCampaignCompleted, emitConversationCompleted, runWorkflowsTick, safeEmit, type WorkflowTickResult } from "./workflows";

export const STALE_MINUTES = 30;

/**
 * Conversations still queued/in_progress after STALE_MINUTES never got a result (lost webhook, crashed dial). Close them as `failed`
 * through the normal post-call path: nothing is billed (not connected, 0 seconds), the contact's retry rules apply, and a late real
 * webhook is then a harmless duplicate. Refund-safe because no usage row exists yet for an unprocessed conversation.
 */
export async function failStaleConversations(pool: Pool, now = new Date(), staleMinutes = STALE_MINUTES): Promise<number> {
  const cutoff = new Date(now.getTime() - staleMinutes * 60000);
  const rows = (await pool.query(`select id, tenant_id, campaign_id from conversations
    where status in ('queued','in_progress') and processed_at is null and channel <> 'whatsapp' and coalesce(started_at, created_at) < $1 order by created_at limit 200`, [cutoff])).rows;
  let n = 0;
  for (const r of rows) {
    const result: ConversationResult = { providerRef: "stale", status: "failed", turns: [], extracted: {}, summary: `No result received within ${staleMinutes} minutes; closed automatically.`,
      usage: { unit: "minute", rawSeconds: 0, connected: false, providerCostPaise: 0 }, startedAt: now.toISOString(), endedAt: now.toISOString() };
    const out = await processResult(pool, r.id, result, now);
    if (!out.processed) continue;
    n++;
    const data = await conversationEventData(pool, r.tenant_id, r.id);
    if (data) await enqueueWebhookEvent(pool, r.tenant_id, "conversation.completed", r.id, data, now);
    await safeEmit(() => emitConversationCompleted(pool, r.tenant_id, r.id, { now }));
    if (r.campaign_id) await completeCampaignIfDone(pool, r.tenant_id, r.campaign_id, now);
  }
  return n;
}

/**
 * Mark running campaigns completed when nothing is left to dial, or when their end date (IST) has passed.
 * Idempotent: only the update that flips the status queues `campaign.completed`.
 */
export async function completeFinishedCampaigns(pool: Pool, now = new Date()): Promise<number> {
  const rows = (await pool.query(`update campaigns c set status='completed' where c.status='running' and (
      (exists (select 1 from campaign_contacts x where x.campaign_id=c.id) and not exists (select 1 from campaign_contacts x where x.campaign_id=c.id and x.status in ('pending','retry','dialing')))
      or (c.ends_on is not null and c.ends_on < ($1::timestamptz at time zone 'Asia/Kolkata')::date)) returning c.id, c.tenant_id`, [now])).rows;
  for (const r of rows) {
    await enqueueWebhookEvent(pool, r.tenant_id, "campaign.completed", r.id, await campaignEventData(pool, r.tenant_id, r.id), now);
    await safeEmit(() => emitCampaignCompleted(pool, r.tenant_id, r.id, { now }));
  }
  return rows.length;
}

/**
 * Demo mode (VOICE_PROVIDER=mock): the mock provider has no webhook, so finish its in-progress calls here with a deterministic result.
 * Only conversations whose provider is 'mock' are touched.
 */
export async function settleMockCalls(pool: Pool, now = new Date()): Promise<number> {
  const rows = (await pool.query(`select v.id, v.tenant_id, v.agent_id, v.agent_version, ct.phone, ct.name, ct.custom from conversations v left join contacts ct on ct.id=v.contact_id
    where v.provider='mock' and v.status='in_progress' and v.processed_at is null order by v.created_at limit 100`)).rows;
  let n = 0;
  for (const r of rows) {
    const m = new MockVoiceProvider();
    const agent = await loadAgentSnapshot(pool, r.agent_id, r.agent_version);
    const { providerRef } = await m.start({ tenantId: r.tenant_id, conversationId: r.id, to: r.phone ?? "+919999999999", agent, vars: {} });
    const result = await m.fetchResult(providerRef);
    const o = await ingestVoiceEvent(pool, { conversationId: r.id, provider: "mock", eventId: `${providerRef}:end`, type: "call.ended", result }, now);
    if (o.status === "processed") n++;
  }
  return n;
}

export interface TickOpts extends DispatchOpts { settleMock?: boolean; fetchImpl?: typeof fetch; staleMinutes?: number; deliverLimit?: number }
export interface TickResult { placed: number; skippedDnc: number; failed: number; staleFailed: number; mockSettled: number; campaignsCompleted: number; webhooksDelivered: number; webhooksFailed: number; whatsapp?: WhatsAppTickResult | { error: string };
  /** Google Business Profile step (0s when GBP is off). */ gbpReviewsCreated?: number; gbpAutoPublished?: number; gbpPostsPublished?: number; gbpErrors?: number;
  workflows?: WorkflowTickResult | null }

/**
 * One short idempotent tick for Vercel Cron (or the worker loop): close stale calls, dispatch, settle mock calls (demo), complete campaigns,
 * deliver due outbound webhooks. Every step is safe to repeat and safe to run concurrently with itself.
 */
export async function runTick(pool: Pool, provider: VoiceProvider, o: TickOpts): Promise<TickResult> {
  const now = o.now ?? new Date();
  const staleFailed = await failStaleConversations(pool, now, o.staleMinutes);
  const d = await dispatchTick(pool, provider, { ...o, now });
  const mockSettled = o.settleMock && provider.provider === "mock" ? await settleMockCalls(pool, now) : 0;
  const campaignsCompleted = await completeFinishedCampaigns(pool, now);
  // WhatsApp sessions/campaigns (isolated: a WhatsApp problem never stops calls or webhook delivery).
  let whatsapp: WhatsAppTickResult | { error: string };
  try { whatsapp = await runWhatsAppTick(pool, { now, log: o.log }); } catch (e) { whatsapp = { error: (e as Error).message }; o.log?.({ level: "error", step: "whatsapp", err: (e as Error).message }); }
  const gbp = await gbpTick(pool, { now, fetchImpl: o.fetchImpl, log: o.log });   // never throws; no-op unless GBP is launched or GBP_ENABLED=on
  // AI Workflows: start scheduled / new-contact runs and execute due runs (before webhook delivery so workflow webhooks go out this tick).
  let workflows: WorkflowTickResult | null = null;
  try { workflows = await runWorkflowsTick(pool, { now, log: o.log }); } catch (e) { (o.log ?? (() => {}))({ level: "error", msg: "workflows tick failed", err: (e as Error).message }); }
  const w = await deliverDueWebhooks(pool, { now, fetchImpl: o.fetchImpl, limit: o.deliverLimit, log: o.log });
  return { ...d, staleFailed, mockSettled, campaignsCompleted, webhooksDelivered: w.delivered, webhooksFailed: w.failed, whatsapp, ...gbp, workflows };
}
