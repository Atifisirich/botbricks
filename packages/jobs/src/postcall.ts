import type { Pool } from "pg";
import { billedMinutes, chargeUsage, nextRetryAt } from "@botbricks/core";
import type { ConversationResult } from "@botbricks/channels";
import { isOptOut } from "@botbricks/channels";

const DEFAULT_RATE = { ratePaise: 700, floorPaise: 500, pulseSeconds: 60, chargeUnanswered: false };

/** Idempotent post-call processing: store result, bill usage, deduct wallet, schedule retry, honour opt-out. Safe to call repeatedly. */
export async function processResult(pool: Pool, conversationId: string, r: ConversationResult, now = new Date()): Promise<{ processed: boolean; chargedPaise: number }> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const conv = (await client.query("select * from conversations where id=$1 for update", [conversationId])).rows[0];
    if (!conv) throw new Error("unknown conversation");
    if (conv.processed_at) { await client.query("rollback"); return { processed: false, chargedPaise: 0 }; }

    const connected = r.status === "completed";
    await client.query(`update conversations set status=$2, outcome=$3, sentiment=$4, summary=$5, duration_sec=$6, recording_path=coalesce($7,recording_path), started_at=$8, ended_at=$9, processed_at=$10 where id=$1`,
      [conversationId, r.status, r.outcome ?? null, r.sentiment ?? null, r.summary ?? null, r.usage.rawSeconds, r.recordingUrl ?? null, r.startedAt, r.endedAt, now]);
    await client.query("insert into transcripts(tenant_id,conversation_id,turns) values ($1,$2,$3) on conflict (conversation_id) do nothing", [conv.tenant_id, conversationId, JSON.stringify(r.turns)]);
    await client.query(`insert into extracted_results(tenant_id,conversation_id,agent_id,"values") values ($1,$2,$3,$4) on conflict (conversation_id) do nothing`, [conv.tenant_id, conversationId, conv.agent_id, JSON.stringify(r.said ? { ...r.extracted, _said: r.said } : r.extracted)]);

    // --- billing ---
    const rc = (await client.query(`select rate_paise, floor_paise, pulse_seconds, charge_unanswered from rate_cards where product_id=$2 and (tenant_id=$1 or tenant_id is null)
       order by (tenant_id is not null) desc limit 1`, [conv.tenant_id, conv.product_id])).rows[0];
    const rate = rc ? { ratePaise: Number(rc.rate_paise), floorPaise: Number(rc.floor_paise), pulseSeconds: rc.pulse_seconds, chargeUnanswered: rc.charge_unanswered } : DEFAULT_RATE;
    // A test call is paid by the platform: nothing leaves the wallet or the bundled minutes. Our own cost is still recorded.
    const isTest = !!conv.campaign_id && !!(await client.query("select 1 from campaigns where id=$1 and is_test", [conv.campaign_id])).rowCount;
    const mins = isTest ? 0 : billedMinutes(r.usage.rawSeconds, connected, { pulseSeconds: rate.pulseSeconds, chargeUnanswered: rate.chargeUnanswered });
    const ent = (await client.query("select bundled_remaining from entitlements where tenant_id=$1 and product_id=$2 for update", [conv.tenant_id, conv.product_id])).rows[0];
    const ch = chargeUsage(mins, Number(ent?.bundled_remaining ?? 0), rate.ratePaise);
    const ins = await client.query(`insert into usage_records(tenant_id,product_id,conversation_id,unit,raw_seconds,billed_units,bundled_used,amount_paise,provider_cost_paise,provider,cost_parts)
       values ($1,$2,$3,'minute',$4,$5,$6,$7,$8,$9,$10) on conflict (conversation_id, product_id) do nothing returning id`,
      [conv.tenant_id, conv.product_id, conversationId, r.usage.rawSeconds, ch.billedMinutes, ch.bundledUsed, ch.amountPaise, r.usage.providerCostPaise, conv.provider, r.usage.costParts ? JSON.stringify(r.usage.costParts) : null]);
    if (ins.rowCount && ch.bundledUsed > 0) await client.query("update entitlements set bundled_remaining=bundled_remaining-$3 where tenant_id=$1 and product_id=$2", [conv.tenant_id, conv.product_id, ch.bundledUsed]);
    if (ins.rowCount && ch.amountPaise > 0) {
      const w = await client.query("update wallets set balance_paise=balance_paise-$2 where tenant_id=$1 returning balance_paise", [conv.tenant_id, ch.amountPaise]);
      await client.query(`insert into wallet_transactions(tenant_id,amount_paise,kind,ref_type,ref_id,balance_after_paise) values ($1,$2,'usage','conversation',$3,$4) on conflict do nothing`,
        [conv.tenant_id, -ch.amountPaise, conversationId, w.rows[0]?.balance_paise ?? null]);
    }

    // --- campaign contact: retry / finish ---
    if (conv.campaign_contact_id) {
      const cc = (await client.query("select cc.attempts, c.max_attempts, c.retry_gap_minutes, c.retry_outcomes from campaign_contacts cc join campaigns c on c.id=cc.campaign_id where cc.id=$1", [conv.campaign_contact_id])).rows[0];
      const key = r.status === "completed" ? (r.outcome ?? "completed") : r.status; // no_answer | busy | failed | voicemail
      const retry = cc ? nextRetryAt(cc.attempts, key, { maxAttempts: cc.max_attempts, gapMinutes: cc.retry_gap_minutes, retryOutcomes: cc.retry_outcomes }, now) : null;
      await client.query("update campaign_contacts set status=$2, last_outcome=$3, next_attempt_at=$4, locked_until=null where id=$1", [conv.campaign_contact_id, retry ? "retry" : "done", key, retry]);
    }
    // --- opt-out: agent outcome or the caller said so -> tenant DNC (applies across channels) ---
    const optedOut = /do[_ ]not[_ ](contact|call)|opt[_ -]?out/i.test(r.outcome ?? "") || r.turns.some(t => t.role === "user" && isOptOut(t.text));
    if (optedOut && conv.contact_id) {
      const ph = (await client.query("select phone from contacts where id=$1", [conv.contact_id])).rows[0]?.phone;
      if (ph) await client.query("insert into dnc_entries(tenant_id,phone,reason,branch_id) values ($1,$2,'opted out on call',(select coalesce(v.branch_id, a.branch_id) from conversations v left join agents a on a.id=v.agent_id where v.id=$3::uuid)) on conflict do nothing", [conv.tenant_id, ph, conversationId]);
    }
    await client.query("commit");
    return { processed: true, chargedPaise: ch.amountPaise };
  } catch (e) { await client.query("rollback"); throw e; } finally { client.release(); }
}
