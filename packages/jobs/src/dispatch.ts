import type { Pool } from "pg";
import { allocateSlots, callLimitSql, canPlaceCall, familyVars, filterDnc, isWithinWindow, type CampaignDemand } from "@botbricks/core";
import type { VoiceProvider } from "@botbricks/channels";
import { loadAgentSnapshot } from "./snapshot";

export interface DispatchOpts { now?: Date; globalLimit: number; log?: (o: Record<string, unknown>) => void; /** Only this campaign (an on-demand call dialled straight away). */ campaignId?: string; /** A super admin testing at night: skips the calling hours. Honoured only together with campaignId. */ anyHour?: boolean }
export interface DispatchResult { placed: number; skippedDnc: number; failed: number }

/** The stand-in saved when a single call is placed without a name must never be said aloud. */
const spokenName = (n: string | null) => (!n || n === "On-demand contact" ? "" : n);
/** A free test call is cut off after this long. */
export const TEST_MAX_SECONDS = 300;

/**
 * One scheduler tick. Safe to run from several workers at once (contacts claimed with FOR UPDATE SKIP LOCKED) and after restarts
 * (a contact is marked 'dialing' with a lock expiry in the same transaction as its conversation row, so it is never dialled twice).
 */
export async function dispatchTick(pool: Pool, provider: VoiceProvider, o: DispatchOpts): Promise<DispatchResult> {
  const now = o.now ?? new Date(); const log = o.log ?? (() => {});
  const res: DispatchResult = { placed: 0, skippedDnc: 0, failed: 0 };

  const camps = (await pool.query(`
    select c.*, t.status as tenant_status, coalesce(${callLimitSql("c.tenant_id::text", "e.max_concurrent")}, 1) as cap, coalesce(w.balance_paise,0) as bal, coalesce(w.credit_limit_paise,0) as credit,
           (e.expires_at is not null and e.expires_at <= $1) as expired
    from campaigns c join tenants t on t.id=c.tenant_id
    left join entitlements e on e.tenant_id=c.tenant_id and e.product_id=(select product_id from agents where id=c.agent_id)
    left join wallets w on w.tenant_id=c.tenant_id
    where c.status='running' and t.status='active' and c.channel='voice'
      and (c.starts_on is null or c.starts_on <= ($1 at time zone 'Asia/Kolkata')::date)
      and (c.ends_on is null or c.ends_on >= ($1 at time zone 'Asia/Kolkata')::date)
      and ($2::uuid is null or c.id = $2::uuid)`, [now, o.campaignId ?? null])).rows;

  // Test calls cost the business nothing, so an empty wallet or an ended plan does not hold them back.
  const usable = camps.filter(c => (c.is_test || (!c.expired && canPlaceCall({ balancePaise: Number(c.bal), creditLimitPaise: Number(c.credit) })))
    && ((o.anyHour === true && !!o.campaignId) || isWithinWindow(now, { startHour: c.window_start, endHour: c.window_end, days: c.days })));
  if (!usable.length) return res;

  const dncByCamp = new Map<string, { tenant: Set<string>; global: Set<string> }>();
  for (const c of usable) {
    const dncRows = (await pool.query("select tenant_id, phone from dnc_entries where tenant_id=$1 or tenant_id is null", [c.tenant_id])).rows;
    const tenant = new Set(dncRows.filter(r => r.tenant_id).map(r => r.phone as string)), global = new Set(dncRows.filter(r => !r.tenant_id).map(r => r.phone as string));
    dncByCamp.set(c.id, { tenant, global });
    // Contacts on a do-not-contact list are never dialled and never use a call slot: flag them all up front.
    const dncAll = [...tenant, ...global];
    if (dncAll.length) {
      const skipped = await pool.query(`update campaign_contacts cc set status='skipped_dnc', last_outcome='do_not_contact', locked_until=null
        from contacts ct where ct.id=cc.contact_id and cc.campaign_id=$1 and cc.status in ('pending','retry') and ct.phone = any($2)`, [c.id, dncAll]);
      res.skippedDnc += skipped.rowCount ?? 0;
    }
  }

  // Counting the calls in progress and claiming new contacts happen under one lock. Calls end at the same moment and each one
  // runs this: without the lock two runs would both see the same free slot and go over the limit.
  const claimedByCamp = new Map<string, any[]>();
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("select pg_advisory_xact_lock(hashtext('botbricks.dispatch'))");
    const active = (await client.query("select tenant_id, count(*)::int n from conversations where status in ('queued','in_progress') and channel <> 'whatsapp' group by 1")).rows;
    const activeByTenant: Record<string, number> = Object.fromEntries(active.map(r => [r.tenant_id, r.n]));
    const activeTotal = active.reduce((s, r) => s + r.n, 0);
    const activeByCampaign: Record<string, number> = Object.fromEntries((await client.query(
      "select campaign_id, count(*)::int n from conversations where status in ('queued','in_progress') and channel <> 'whatsapp' and campaign_id is not null group by 1")).rows.map(r => [r.campaign_id, r.n]));

    const demands: CampaignDemand[] = [];
    for (const c of usable) {
      // Read again inside the lock: a campaign paused a moment ago must not place another call.
      const live = (await client.query("select status, concurrency from campaigns where id=$1", [c.id])).rows[0];
      if (live?.status !== "running") continue;
      const pending = (await client.query(`select count(*)::int n from campaign_contacts where campaign_id=$1 and status in ('pending','retry')
        and (next_attempt_at is null or next_attempt_at<=$2) and (locked_until is null or locked_until<=$2)`, [c.id, now])).rows[0].n as number;
      // The campaign's own limit counts only its own calls; the business's limit counts all of them.
      const room = Math.min(pending, Number(live.concurrency) - (activeByCampaign[c.id] ?? 0));
      if (room > 0) demands.push({ campaignId: c.id, tenantId: c.tenant_id, pending: room, tenantCap: Number(c.cap) });
    }
    const slots = allocateSlots(demands, { activeByTenant, activeTotal }, o.globalLimit);

    for (const c of usable) {
      const n = slots[c.id] ?? 0; if (n <= 0) continue;
      const claimed = (await client.query(`select cc.id as cc_id, cc.attempts, cc.last_outcome, ct.id as contact_id, ct.name, ct.phone, ct.custom
        from campaign_contacts cc join contacts ct on ct.id=cc.contact_id
        where cc.campaign_id=$1 and cc.status in ('pending','retry') and (cc.next_attempt_at is null or cc.next_attempt_at<=$2) and (cc.locked_until is null or cc.locked_until<=$2)
        order by cc.next_attempt_at nulls first, cc.id limit $3 for update of cc skip locked`, [c.id, now, n])).rows;
      const dnc = dncByCamp.get(c.id)!;
      const { allowed, blocked } = filterDnc(claimed, dnc.tenant, dnc.global);
      for (const b of blocked) { await client.query("update campaign_contacts set status='skipped_dnc', last_outcome='do_not_contact' where id=$1", [b.cc_id]); res.skippedDnc++; } // race safety net
      for (const a of allowed) {
        const conv = (await client.query(`insert into conversations(tenant_id,product_id,channel,agent_id,agent_version,campaign_id,campaign_contact_id,contact_id,branch_id,direction,provider,status,started_at)
          values ($1,(select product_id from agents where id=$2),'voice',$2,$3,$4,$5,$6,$7,'outbound',$8,'queued',$9) returning id`,
          [c.tenant_id, c.agent_id, c.agent_version, c.id, a.cc_id, a.contact_id, c.branch_id, provider.provider, now])).rows[0];
        await client.query("update campaign_contacts set status='dialing', attempts=attempts+1, locked_until=$2 where id=$1", [a.cc_id, new Date(now.getTime() + 15 * 60000)]);
        (a as { conversationId?: string }).conversationId = conv.id;
      }
      if (allowed.length) claimedByCamp.set(c.id, allowed);
    }
    await client.query("commit");
  } catch (e) { await client.query("rollback"); throw e; } finally { client.release(); }

  for (const c of usable) {
    const claimed = claimedByCamp.get(c.id); if (!claimed) continue;
    const loaded = await loadAgentSnapshot(pool, c.agent_id, c.agent_version);
    const snapshot = c.is_test ? { ...loaded, maxDurationSec: Math.min(loaded.maxDurationSec, TEST_MAX_SECONDS) } : loaded;
    const bizName = (await pool.query("select name from tenants where id=$1", [c.tenant_id])).rows[0].name as string;

    // Our own pipeline dials from the number allotted to this business; without one, the platform's default caller ID.
    const fromNumber: string | undefined = claimed.length && provider.provider === "plivo_pipeline"
      ? (await pool.query("select e164 from phone_numbers where tenant_id=$1 and provider='plivo' and direction in ('outbound','both') order by e164 limit 1", [c.tenant_id])).rows[0]?.e164
      : undefined;
    for (const a of claimed) {
      try {
        const { providerRef } = await provider.start({ tenantId: c.tenant_id, conversationId: a.conversationId, to: a.phone, fromNumber, agent: snapshot,
          // A parent with several children: {{children}} pairs each child with their class (see familyVars).
          vars: { ...Object.fromEntries(Object.entries(a.custom ?? {}).map(([k, v]) => [k, String(v)])), ...familyVars(a.custom ?? {}), contact_name: spokenName(a.name), name: spokenName(a.name), business_name: bizName,
            // The person asked for this call: the agent says so instead of starting over as if they had never spoken.
            ...(/call.?back/i.test(a.last_outcome ?? "") ? { _callback: "yes" } : {}) } });
        await pool.query("update conversations set provider_ref=$2, status='in_progress' where id=$1", [a.conversationId, providerRef]);
        res.placed++;
      } catch (e) {
        // Provider refused: release the contact for a later try (not counted as an attempt), mark the conversation failed.
        const kind = (e as { kind?: string }).kind;
        await pool.query("update conversations set status='failed', ended_at=now(), summary=$2 where id=$1", [a.conversationId, String((e as Error).message).slice(0, 300)]);
        await pool.query("update campaign_contacts set status='retry', attempts=greatest(attempts-1,0), next_attempt_at=$2, locked_until=null where id=$1", [a.cc_id, new Date(now.getTime() + 10 * 60000)]);
        if (kind === "empty") await pool.query("update campaigns set status='paused' where id=$1", [c.id]);
        log({ level: "error", tenant_id: c.tenant_id, conversation_id: a.conversationId, msg: "provider refused call", err: (e as Error).message }); res.failed++;
      }
    }
  }
  return res;
}
