import type { Pool } from "pg";
import type { ConversationResult } from "@botbricks/channels";
import { processResult } from "./postcall";
import { campaignEventData, conversationEventData, enqueueWebhookEvent } from "./outbound";
import { emitCampaignCompleted, emitConversationCompleted, safeEmit } from "./workflows";

export interface VoiceEventInput {
  conversationId: string;
  /** Provider that must own the conversation (guards a token/secret for one provider being used against another's call). */
  provider?: string;
  /** Provider event id: (conversation, eventId) is unique, so duplicates are recognised. */
  eventId: string;
  type: "call.ended" | "call.recording";
  result?: ConversationResult;
  recordingUrl?: string;
  /** Callee asked not to be contacted: add the contact's number to the tenant DNC list. */
  doNotContact?: boolean;
}
export type VoiceEventOutcome =
  | { status: "unknown" }                       // no such conversation (or wrong provider): acknowledge, do not retry
  | { status: "duplicate"; tenantId: string }   // already processed: acknowledge with 200
  | { status: "recorded"; tenantId: string }    // recording URL stored
  | { status: "processed"; tenantId: string; chargedPaise: number };

/** Mark a campaign completed if nothing is left to dial, and queue `campaign.completed` exactly once (only the winner of the status flip enqueues). */
export async function completeCampaignIfDone(pool: Pool, tenantId: string, campaignId: string, now = new Date()): Promise<boolean> {
  const r = await pool.query(`update campaigns c set status='completed' where c.id=$1 and c.tenant_id=$2 and c.status='running'
    and exists (select 1 from campaign_contacts x where x.campaign_id=c.id)
    and not exists (select 1 from campaign_contacts x where x.campaign_id=c.id and x.status in ('pending','retry','dialing')) returning c.id`, [campaignId, tenantId]);
  if (!r.rowCount) return false;
  if ((await pool.query("select 1 from campaigns where id=$1 and is_test", [campaignId])).rowCount) return true;
  await enqueueWebhookEvent(pool, tenantId, "campaign.completed", campaignId, await campaignEventData(pool, tenantId, campaignId), now);
  await safeEmit(() => emitCampaignCompleted(pool, tenantId, campaignId, { now })); // AI Workflows (no-op when off)
  return true;
}

/**
 * Shared entry for every voice provider's webhook (Sarvam, voice-server envelope, mock settle, inbound).
 * Idempotent: replays return `duplicate`; money, results, webhooks and DNC are each written at most once.
 */
export async function ingestVoiceEvent(pool: Pool, e: VoiceEventInput, now = new Date()): Promise<VoiceEventOutcome> {
  const conv = (await pool.query("select id, tenant_id, contact_id, provider, processed_at, campaign_id, campaign_contact_id from conversations where id=$1", [e.conversationId])).rows[0];
  if (!conv || (e.provider && conv.provider && conv.provider !== e.provider)) return { status: "unknown" };
  const tenantId = conv.tenant_id as string;

  await pool.query("insert into conversation_events(tenant_id,conversation_id,type,payload,provider_event_id) values ($1,$2,$3,$4,$5) on conflict (conversation_id, provider_event_id) do nothing",
    [tenantId, conv.id, e.type, JSON.stringify({ status: e.result?.status ?? null, doNotContact: !!e.doNotContact }), e.eventId]);

  if (e.type === "call.recording") {
    if (e.recordingUrl) await pool.query("update conversations set recording_path=$2 where id=$1 and tenant_id=$3", [conv.id, e.recordingUrl, tenantId]);
    return { status: "recorded", tenantId };
  }
  if (!e.result) return { status: "unknown" };

  const out = await processResult(pool, conv.id, e.result, now);
  if (e.doNotContact && conv.contact_id) await addToDnc(pool, tenantId, conv.contact_id, conv.campaign_contact_id, "opted out on call", conv.id);
  if (!out.processed) return { status: "duplicate", tenantId };

  // A test call is practice: the business's own systems and follow-ups must not act on it.
  const isTest = !!conv.campaign_id && !!(await pool.query("select 1 from campaigns where id=$1 and is_test", [conv.campaign_id])).rowCount;
  if (!isTest) {
    const data = await conversationEventData(pool, tenantId, conv.id);
    if (data) await enqueueWebhookEvent(pool, tenantId, "conversation.completed", conv.id, data, now);
    await safeEmit(() => emitConversationCompleted(pool, tenantId, conv.id, { now })); // AI Workflows (no-op when off)
  }
  if (conv.campaign_id) await completeCampaignIfDone(pool, tenantId, conv.campaign_id, now);
  return { status: "processed", tenantId, chargedPaise: out.chargedPaise };
}

/** The entry records the call's branch (for who may SEE it); blocking stays tenant-wide. */
async function addToDnc(pool: Pool, tenantId: string, contactId: string, campaignContactId: string | null, reason: string, conversationId: string) {
  const ph = (await pool.query("select phone from contacts where id=$1 and tenant_id=$2", [contactId, tenantId])).rows[0]?.phone;
  if (!ph) return;
  await pool.query("insert into dnc_entries(tenant_id,phone,reason,branch_id) values ($1,$2,$3,(select coalesce(v.branch_id, a.branch_id) from conversations v left join agents a on a.id=v.agent_id where v.id=$4)) on conflict do nothing", [tenantId, ph, reason, conversationId]);
  if (campaignContactId) await pool.query("update campaign_contacts set status='skipped_dnc', last_outcome='do_not_contact', next_attempt_at=null, locked_until=null where id=$1 and tenant_id=$2 and status in ('retry','pending')", [campaignContactId, tenantId]);
}
