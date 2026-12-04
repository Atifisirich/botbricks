/**
 * WhatsApp campaigns: the existing campaigns / campaign_contacts tables with campaigns.channel='whatsapp' and a whatsapp_campaigns row
 * (template + variable mapping). Each contact gets ONE approved template; replies flow into the Inbox as the same conversation.
 * Same guards as calls: tenant active, entitlement, wallet floor, 9 am-9 pm IST window (and the campaign's own days/hours), DNC.
 */
import type { Pool } from "pg";
import { canPlaceCall, isWithinWindow } from "@botbricks/core";
import { isOnDnc } from "@botbricks/channels";
import { startWhatsAppTemplateConversation, whatsappProductOn, type WaDeps } from "./engine";

/** Resolve the variable mapping for one contact: "contact_name", "custom:<key>", "text:<literal>", "business_name". */
export function resolveTemplateVariables(mapping: string[], contact: { name: string; custom: Record<string, unknown> }, businessName: string): string[] {
  return mapping.map(m => {
    if (m === "contact_name") return contact.name;
    if (m === "business_name") return businessName;
    if (m.startsWith("custom:")) return String(contact.custom?.[m.slice(7)] ?? "");
    if (m.startsWith("text:")) return m.slice(5);
    return "";
  }).map(v => v.trim() || "-");
}

export interface WaDispatchResult { sent: number; skippedDnc: number; failed: number }

/** One tick. Contacts are claimed with FOR UPDATE SKIP LOCKED and marked before sending, so two workers never message the same person twice. */
export async function whatsappDispatchTick(pool: Pool, d: WaDeps & { perCampaign?: number } = {}): Promise<WaDispatchResult> {
  const now = d.now ?? new Date(), log = d.log ?? (() => {});
  const out: WaDispatchResult = { sent: 0, skippedDnc: 0, failed: 0 };
  if (!(await whatsappProductOn(pool, d.processEnv))) return out;
  const camps = (await pool.query(`
    select c.*, w.template_id, w.variables, t.name as tenant_name, tp.name as template_name, tp.language as template_language, tp.status as template_status,
           coalesce(wl.balance_paise,0) as bal, coalesce(wl.credit_limit_paise,0) as credit, e.tenant_id as ent, e.expires_at
    from campaigns c join whatsapp_campaigns w on w.campaign_id=c.id and w.tenant_id=c.tenant_id
    join whatsapp_templates tp on tp.id=w.template_id and tp.tenant_id=c.tenant_id
    join tenants t on t.id=c.tenant_id
    left join entitlements e on e.tenant_id=c.tenant_id and e.product_id=(select id from products where slug='whatsapp')
    left join wallets wl on wl.tenant_id=c.tenant_id
    where c.channel='whatsapp' and c.status='running' and t.status='active'
      and (c.starts_on is null or c.starts_on <= ($1 at time zone 'Asia/Kolkata')::date)
      and (c.ends_on is null or c.ends_on >= ($1 at time zone 'Asia/Kolkata')::date)`, [now])).rows;
  for (const c of camps) {
    if (!c.ent || (c.expires_at && new Date(c.expires_at) <= now)) continue;
    if (!canPlaceCall({ balancePaise: Number(c.bal), creditLimitPaise: Number(c.credit) })) continue;
    if (!isWithinWindow(now, { startHour: c.window_start, endHour: c.window_end, days: c.days })) continue;
    if (String(c.template_status).toUpperCase() !== "APPROVED") { log({ level: "warn", campaign_id: c.id, msg: "template not approved; campaign waits" }); continue; }

    const client = await pool.connect(); let claimed: any[] = [];
    try {
      await client.query("begin");
      claimed = (await client.query(`select cc.id as cc_id, ct.id as contact_id, ct.name, ct.phone, ct.custom from campaign_contacts cc join contacts ct on ct.id=cc.contact_id
        where cc.campaign_id=$1 and cc.status in ('pending','retry') and (cc.next_attempt_at is null or cc.next_attempt_at<=$2) and (cc.locked_until is null or cc.locked_until<=$2)
        order by cc.id limit $3 for update of cc skip locked`, [c.id, now, Math.max(1, Math.min(200, d.perCampaign ?? Number(c.concurrency) * 10))])).rows;
      for (const a of claimed) await client.query("update campaign_contacts set status='dialing', attempts=attempts+1, locked_until=$2 where id=$1", [a.cc_id, new Date(now.getTime() + 15 * 60000)]);
      await client.query("commit");
    } catch (e) { await client.query("rollback").catch(() => {}); throw e; } finally { client.release(); }

    for (const a of claimed) {
      if (await isOnDnc(pool, c.tenant_id, a.phone)) {
        await pool.query("update campaign_contacts set status='skipped_dnc', last_outcome='do_not_contact', locked_until=null where id=$1", [a.cc_id]); out.skippedDnc++; continue;
      }
      try {
        const vars = resolveTemplateVariables(Array.isArray(c.variables) ? c.variables : [], { name: a.name, custom: a.custom ?? {} }, c.tenant_name);
        await startWhatsAppTemplateConversation(pool, { tenantId: c.tenant_id, to: a.phone, templateName: c.template_name, language: c.template_language, variables: vars,
          agentId: c.agent_id, campaignId: c.id, campaignContactId: a.cc_id, contactId: a.contact_id }, { ...d, now });
        // Sent: the contact is done for dispatch purposes; the conversation's outcome is written to last_outcome when it closes.
        await pool.query("update campaign_contacts set status='done', last_outcome='sent', locked_until=null where id=$1 and status='dialing'", [a.cc_id]);
        out.sent++;
      } catch (e) {
        const retryable = !!(e as { retryable?: boolean }).retryable;
        await pool.query("update campaign_contacts set status=$2, last_outcome=$3, next_attempt_at=$4, locked_until=null, attempts=case when $2='retry' then greatest(attempts-1,0) else attempts end where id=$1",
          [a.cc_id, retryable ? "retry" : "done", retryable ? null : "failed", retryable ? new Date(now.getTime() + 10 * 60000) : null]);
        if ((e as { code?: string }).code === "dnc") { await pool.query("update campaign_contacts set status='skipped_dnc', last_outcome='do_not_contact' where id=$1", [a.cc_id]); out.skippedDnc++; continue; }
        log({ level: "error", tenant_id: c.tenant_id, campaign_id: c.id, msg: "whatsapp template send failed", err: (e as Error).message }); out.failed++;
      }
    }
  }
  return out;
}
