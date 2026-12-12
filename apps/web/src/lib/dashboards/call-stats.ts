/**
 * How a campaign's calls add up: first calls, automatic retries, call-backs the person asked for and calls made again by hand,
 * and for retries and call-backs, how many were due, done, still waiting or not possible. Every call counts once.
 */
import { branchCond, type BranchIds } from "../auth/branch";
import type { Q } from "../campaigns/common";

export interface CallStats {
  /** People in the list, and how many of them have had at least one call. */
  contacts: number; called: number;
  totalCalls: number; firstCalls: number;
  /** Calls after the first, by why they were made. */
  repeat: { total: number; retryUnanswered: number; callback: number; again: number };
  /** Automatic retries for calls that were not answered (no answer, busy, voicemail, failed). */
  retries: { due: number; done: number; waiting: number; stopped: number };
  /** Call-backs: the person asked to be called at another time. */
  callbacks: { asked: number; done: number; booked: number; notBooked: number; nextAt: Date | null };
  /** First and last call, for the report's dates. */
  firstAt: Date | null; lastAt: Date | null;
  /** Total talk time, minutes. */
  minutes: number;
}

const CALLBACK = "call.?back";
const UNANSWERED = ["no_answer", "busy", "failed", "voicemail"];

export async function loadCallStats(db: Q, tenantId: string, campaignIds: string[], branchIds?: BranchIds): Promise<CallStats> {
  const params: unknown[] = [campaignIds, tenantId, UNANSWERED];
  const scope = branchCond(branchIds, "coalesce(v.branch_id, (select a.branch_id from agents a where a.id=v.agent_id))", params);
  const r = (await db.query(`
    with calls as (
      select v.campaign_contact_id cc, v.status::text st, v.outcome, coalesce(v.started_at, v.created_at) at, coalesce(v.duration_sec, 0) secs,
        row_number() over (partition by v.campaign_contact_id order by v.created_at, v.id) n,
        lag(v.status::text) over (partition by v.campaign_contact_id order by v.created_at, v.id) pst,
        lag(v.outcome) over (partition by v.campaign_contact_id order by v.created_at, v.id) pout
      from conversations v where v.campaign_id = any($1::uuid[]) and v.tenant_id=$2 and ${scope}),
    kinds as (
      select *, case when n = 1 then 'first' when pout ~* '${CALLBACK}' then 'callback' when pst = any($3::text[]) then 'retry' else 'again' end kind from calls),
    people as (
      select cc.id, cc.status::text qst, cc.next_attempt_at, cc.last_outcome,
        bool_or(k.n = 1 and k.st = any($3::text[])) first_unanswered,
        bool_or(k.kind = 'retry') retried,
        bool_or(k.outcome ~* '${CALLBACK}') asked_callback,
        bool_or(k.kind = 'callback') called_back,
        bool_or(k.st = 'completed') answered,
        count(k.n) calls
      from campaign_contacts cc left join kinds k on k.cc = cc.id
      where cc.campaign_id = any($1::uuid[]) and cc.tenant_id=$2 group by cc.id)
    select
      (select count(*) from people)::int contacts,
      (select count(*) from people where calls > 0)::int called,
      (select count(*) from kinds)::int total_calls,
      (select count(*) from kinds where kind='first')::int first_calls,
      (select count(*) from kinds where kind='retry')::int retry_calls,
      (select count(*) from kinds where kind='callback')::int callback_calls,
      (select count(*) from kinds where kind='again')::int again_calls,
      (select count(*) from people where first_unanswered)::int retry_due,
      (select count(*) from people where first_unanswered and retried)::int retry_done,
      (select count(*) from people where first_unanswered and not retried and qst in ('retry','pending','dialing'))::int retry_waiting,
      (select count(*) from people where first_unanswered and not retried and qst not in ('retry','pending','dialing'))::int retry_stopped,
      (select count(*) from people where asked_callback)::int cb_asked,
      (select count(*) from people where asked_callback and called_back)::int cb_done,
      (select count(*) from people where asked_callback and not called_back and qst = 'retry')::int cb_booked,
      (select min(next_attempt_at) from people where asked_callback and not called_back and qst = 'retry') cb_next,
      (select min(at) from kinds) first_at, (select max(at) from kinds) last_at,
      (select coalesce(sum(secs), 0) from kinds)::int secs`, params)).rows[0];
  return {
    contacts: r.contacts, called: r.called, totalCalls: r.total_calls, firstCalls: r.first_calls,
    repeat: { total: r.retry_calls + r.callback_calls + r.again_calls, retryUnanswered: r.retry_calls, callback: r.callback_calls, again: r.again_calls },
    retries: { due: r.retry_due, done: r.retry_done, waiting: r.retry_waiting, stopped: r.retry_stopped },
    callbacks: { asked: r.cb_asked, done: r.cb_done, booked: r.cb_booked, notBooked: Math.max(0, r.cb_asked - r.cb_done - r.cb_booked), nextAt: r.cb_next ? new Date(r.cb_next) : null },
    firstAt: r.first_at ? new Date(r.first_at) : null, lastAt: r.last_at ? new Date(r.last_at) : null,
    minutes: Math.round(r.secs / 60),
  };
}
