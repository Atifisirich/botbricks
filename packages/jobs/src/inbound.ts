import type { Pool } from "pg";
import { parseSarvamWebhook, type ConversationResult } from "@botbricks/channels";
import { toE164IN } from "@botbricks/core";
import { ingestVoiceEvent, type VoiceEventOutcome } from "./ingest";

const pick = (p: Record<string, unknown>, keys: string[]): string | null => {
  for (const k of keys) { const v = p[k]; if (typeof v === "string" && v.trim()) return v.trim(); }
  return null;
};

export interface InboundCall { provider: string; providerRef: string; called: string; caller: string | null; result: ConversationResult | null }

/**
 * Provider-agnostic summary of an inbound-call webhook from Sarvam. Field names are tolerant (several aliases) because the inbound payload
 * shape is not documented in this repo: TODO(verify-against-docs) once a real inbound event is captured.
 * The end-of-call part reuses the same parser as outbound calls (needs attempt_id; call_id / id are accepted as aliases).
 */
export function parseSarvamInbound(raw: string, now = new Date()): InboundCall {
  const p = JSON.parse(raw) as Record<string, unknown>;
  const ref = pick(p, ["attempt_id", "call_id", "id", "session_id"]);
  if (!ref) throw new Error("inbound webhook missing call id");
  const called = pick(p, ["agent_phone_number", "called_number", "to_number", "to", "destination", "callee"]);
  if (!called) throw new Error("inbound webhook missing called number");
  const caller = pick(p, ["user_phone_number", "caller_number", "from_number", "from", "caller"]);
  const ended = p.status !== undefined || p.duration !== undefined || Array.isArray(p.interaction_transcript);
  const result = ended ? parseSarvamWebhook(JSON.stringify({ ...p, attempt_id: ref }), now).result : null;
  return { provider: "sarvam", providerRef: ref, called, caller, result };
}

const e164 = (n: string) => toE164IN(n) ?? (/^\+\d{7,15}$/.test(n.replace(/[\s-]/g, "")) ? n.replace(/[\s-]/g, "") : null);

/**
 * Map the called number (phone_numbers.e164) to its agent, create the inbound conversation once (unique provider+provider_ref), and, when the
 * event carries the end-of-call result, process it through the same idempotent path as outbound calls.
 */
export async function handleInboundCall(pool: Pool, call: InboundCall, now = new Date()): Promise<{ status: "no_agent" | "created" | VoiceEventOutcome["status"]; conversationId?: string }> {
  const called = e164(call.called);
  if (!called) return { status: "no_agent" };
  const num = (await pool.query(`select p.tenant_id, p.agent_id, a.product_id, coalesce(a.live_version, a.current_version) as current_version, a.status as agent_status, t.status as tenant_status
    from phone_numbers p join agents a on a.id=p.agent_id and a.tenant_id=p.tenant_id join tenants t on t.id=p.tenant_id
    where p.e164=$1 and p.direction in ('inbound','both')`, [called])).rows[0];
  if (!num || num.tenant_status !== "active" || num.agent_status === "archived") return { status: "no_agent" };

  const callerE164 = call.caller ? e164(call.caller) : null;
  const contactId = callerE164 ? (await pool.query("select id from contacts where tenant_id=$1 and phone=$2 order by created_at limit 1", [num.tenant_id, callerE164])).rows[0]?.id ?? null : null;
  const ins = await pool.query(`insert into conversations(tenant_id,product_id,channel,agent_id,agent_version,contact_id,direction,provider,provider_ref,status,started_at)
    values ($1,$2,'voice',$3,$4,$5,'inbound',$6,$7,'in_progress',$8) on conflict (provider, provider_ref) do nothing returning id`,
    [num.tenant_id, num.product_id, num.agent_id, num.current_version, contactId, call.provider, call.providerRef, now]);
  const id: string = ins.rows[0]?.id ?? (await pool.query("select id from conversations where provider=$1 and provider_ref=$2 and tenant_id=$3", [call.provider, call.providerRef, num.tenant_id])).rows[0]?.id;
  if (!id) return { status: "no_agent" };
  if (ins.rows[0] && callerE164) await pool.query("insert into conversation_events(tenant_id,conversation_id,type,payload,provider_event_id) values ($1,$2,'call.started',$3,$4) on conflict do nothing",
    [num.tenant_id, id, JSON.stringify({ caller: callerE164, called }), `${call.providerRef}:start`]);
  if (!call.result) return { status: "created", conversationId: id };
  const out = await ingestVoiceEvent(pool, { conversationId: id, provider: call.provider, eventId: `${call.providerRef}:end`, type: "call.ended", result: call.result }, now);
  return { status: out.status, conversationId: id };
}
