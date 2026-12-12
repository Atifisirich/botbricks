import type { Pool } from "pg";
import { applyShortCall, billedMinutes, callbackAt, chargeUsage, nextRetryAt, type ShortCallRule } from "@botbricks/core";
import type { ConversationResult } from "@botbricks/channels";
import { isOptOut, shortCallKey } from "@botbricks/channels";
import { mailerFromEnv, type Mailer } from "./mailer";

const DEFAULT_RATE = { ratePaise: 700, floorPaise: 500, pulseSeconds: 60, chargeUnanswered: false };

/** Idempotent post-call processing: store result, bill usage, deduct wallet, schedule retry, honour opt-out. Safe to call repeatedly. */
export async function processResult(pool: Pool, conversationId: string, r: ConversationResult, now = new Date(), mailer?: Mailer): Promise<{ processed: boolean; chargedPaise: number }> {
  const client = await pool.connect();
  let alertTest = true;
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
    alertTest = isTest;
    const mins = isTest ? 0 : billedMinutes(r.usage.rawSeconds, connected, { pulseSeconds: rate.pulseSeconds, chargeUnanswered: rate.chargeUnanswered });
    const ent = (await client.query("select bundled_remaining from entitlements where tenant_id=$1 and product_id=$2 for update", [conv.tenant_id, conv.product_id])).rows[0];
    const ch = chargeUsage(mins, Number(ent?.bundled_remaining ?? 0), rate.ratePaise);
    // A short answered call has its own price when the business has one (Sloka: under 30 seconds, Rs 3).
    const short = (await client.query("select value from platform_settings where key=$1", [shortCallKey(conv.tenant_id)])).rows[0]?.value as ShortCallRule | undefined;
    ch.amountPaise = applyShortCall(ch.amountPaise, r.usage.rawSeconds, connected, short && Number(short.seconds) > 0 ? { seconds: Number(short.seconds), paise: Number(short.paise) } : null);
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
      const cc = (await client.query("select cc.attempts, c.max_attempts, c.retry_gap_minutes, c.retry_outcomes, c.window_start, c.window_end, c.days, c.is_test from campaign_contacts cc join campaigns c on c.id=cc.campaign_id where cc.id=$1", [conv.campaign_contact_id])).rows[0];
      const key = r.status === "completed" ? (r.outcome ?? "completed") : r.status; // no_answer | busy | failed | voicemail
      let retry = cc ? nextRetryAt(cc.attempts, key, { maxAttempts: cc.max_attempts, gapMinutes: cc.retry_gap_minutes, retryOutcomes: cc.retry_outcomes }, now) : null;
      // They asked to be called back at a time: the agent calls them then. At most twice for one person, so it cannot loop.
      if (cc && !retry && !cc.is_test && r.status === "completed" && /call.?back/i.test(r.outcome ?? "")) {
        const asked = Object.entries(r.extracted ?? {}).find(([k, v]) => /call.?back/i.test(k) && typeof v === "string")?.[1] as string | undefined;
        const before = Number((await client.query("select count(*) n from conversations where campaign_contact_id=$1 and outcome ~* 'call.?back'", [conv.campaign_contact_id])).rows[0].n);
        const window = { startHour: cc.window_start, endHour: cc.window_end, days: cc.days };
        // No time they gave could be read ("call me later"): call back in three hours, or when calling hours open next.
        if (before <= 2) retry = (asked ? callbackAt(asked, now, window) : null) ?? callbackAt("in 3 hours", now, window);
      }
      await client.query("update campaign_contacts set status=$2, last_outcome=$3, next_attempt_at=$4, locked_until=null where id=$1", [conv.campaign_contact_id, retry ? "retry" : "done", key, retry]);
    }
    // --- opt-out: agent outcome or the caller said so -> tenant DNC (applies across channels) ---
    const optedOut = /do[_ ]not[_ ](contact|call)|opt[_ -]?out/i.test(r.outcome ?? "") || r.turns.some(t => t.role === "user" && isOptOut(t.text));
    if (optedOut && conv.contact_id) {
      const ph = (await client.query("select phone from contacts where id=$1", [conv.contact_id])).rows[0]?.phone;
      if (ph) await client.query("insert into dnc_entries(tenant_id,phone,reason,branch_id) values ($1,$2,'opted out on call',(select coalesce(v.branch_id, a.branch_id) from conversations v left join agents a on a.id=v.agent_id where v.id=$3::uuid)) on conflict do nothing", [conv.tenant_id, ph, conversationId]);
    }
    await client.query("commit");
    // After the commit and never fatal: a mail problem must not undo the stored result or the billing.
    if (!alertTest) await sendAlert(pool, conv, r, mailer ?? mailerFromEnv()).catch(e => console.error(JSON.stringify({ msg: "alert not sent", conversationId, error: (e as Error).message })));
    return { processed: true, chargedPaise: ch.amountPaise };
  } catch (e) { await client.query("rollback"); throw e; } finally { client.release(); }
}

/**
 * An email to the business's admins the moment a call ends with a result the agent marks as an alert (for example an urgent concern),
 * so it is seen in minutes, not when someone next opens the dashboard. Test calls never send one.
 */
async function sendAlert(pool: Pool, conv: { tenant_id: string; agent_id: string; agent_version: number | null; campaign_id: string | null; contact_id: string | null }, r: ConversationResult, mailer: Mailer): Promise<void> {
  if (!r.outcome || r.status !== "completed") return;
  const a = (await pool.query(`select a.name as agent, coalesce((select v.config->'resultLogic'->'alert' from agent_versions v where v.agent_id=a.id and v.version=$2), '[]'::jsonb) as alerts, t.name as business
    from agents a join tenants t on t.id=a.tenant_id where a.id=$1`, [conv.agent_id, conv.agent_version])).rows[0];
  const alerts: string[] = Array.isArray(a?.alerts) ? a.alerts : [];
  if (!a || !alerts.includes(r.outcome)) return;
  const to = (await pool.query("select p.email from memberships m join profiles p on p.user_id=m.user_id where m.tenant_id=$1 and m.role='tenant_admin' and p.email is not null", [conv.tenant_id])).rows.map(x => x.email as string);
  if (!to.length) return;
  const who = conv.contact_id ? (await pool.query("select name, phone, custom from contacts where id=$1", [conv.contact_id])).rows[0] : undefined;
  const child = typeof who?.custom?.child_name === "string" ? who.custom.child_name : "";
  const why = typeof r.extracted?._why === "string" ? r.extracted._why : "";
  const base = (process.env.APP_BASE_URL ?? "").replace(/\/$/, "");
  const lines = [
    `${a.agent} has just finished a call with ${who?.name ?? "a contact"}${child ? ` (parent of ${child})` : ""}${who?.phone ? `, ${who.phone}` : ""}.`,
    `Result: ${r.outcome}`,
    ...(why ? [`Why: ${why}`] : []),
    ...(r.said ? [`They said: "${r.said}"`] : []),
    ...(r.summary ? [`Summary: ${r.summary}`] : []),
    ...(base && conv.campaign_id ? ["", `Open the dashboard: ${base}/campaigns/${conv.campaign_id}/dashboard`] : []),
  ];
  await mailer.send({ to, subject: `${a.business}: ${r.outcome}${who?.name ? ` - ${who.name}` : ""}`, text: lines.join("\n") });
}
