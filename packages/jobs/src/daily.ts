import type { Pool } from "pg";
import { dueBillReminders, expireSubscriptions, formatInr, markBillReminded, markLowBalanceAlerted, markReminderSent, selectLowBalanceAlerts, selectRenewalReminders } from "@botbricks/billing";
import { runDueReports } from "@botbricks/dashboards";
import type { Mailer } from "./mailer";
import { deliverDueWebhooks } from "./outbound";
import { purgeExpiredData } from "./retention";
import type { StorageEnv } from "./storage";
import { storageEnv } from "./storage";

export interface DailyOpts { now?: Date; mailer: Mailer; appUrl?: string; storage?: StorageEnv | null; log?: (o: Record<string, unknown>) => void }
export interface DailySummary {
  billReminders: number; remindersSent: number; remindersSkippedNoEmail: number; expired: number; lowBalanceAlerts: number;
  reportsSent: number; reportsFailed: number; retention: { tenants: number; transcripts: number; recordings: number; summaries: number };
  housekeeping: { oldDeliveries: number; oldRateWindows: number }; errors: { step: string; error: string }[];
}

/**
 * Daily housekeeping, safe to run more than once a day: reminder/alert tables dedupe, expiry only touches active-but-ended terms,
 * reports track last_sent_at, retention purges nothing the second time. Each step is isolated so one failure never blocks the rest.
 */
export async function runDaily(pool: Pool, o: DailyOpts): Promise<DailySummary> {
  const now = o.now ?? new Date(), log = o.log ?? (() => {});
  const s: DailySummary = { billReminders: 0, remindersSent: 0, remindersSkippedNoEmail: 0, expired: 0, lowBalanceAlerts: 0, reportsSent: 0, reportsFailed: 0,
    retention: { tenants: 0, transcripts: 0, recordings: 0, summaries: 0 }, housekeeping: { oldDeliveries: 0, oldRateWindows: 0 }, errors: [] };
  const step = async (name: string, fn: () => Promise<void>) => { try { await fn(); } catch (e) { s.errors.push({ step: name, error: (e as Error).message }); log({ level: "error", step: name, err: (e as Error).message }); } };
  const link = o.appUrl ? `\n\nManage billing: ${o.appUrl.replace(/\/$/, "")}/billing` : "";

  await step("renewal_reminders", async () => {
    for (const c of await selectRenewalReminders(pool, now)) {
      if (!c.billingEmail) { s.remindersSkippedNoEmail++; continue; }
      const days = Math.max(0, Math.ceil((c.endsAt.getTime() - now.getTime()) / 86400000));
      await o.mailer.send({ to: [c.billingEmail], subject: `${c.productName} renews in ${days} day${days === 1 ? "" : "s"}`,
        text: `Hello ${c.tenantName},\n\nYour ${c.productName} plan ends on ${c.endsAt.toISOString().slice(0, 10)}. Renew before then to keep your agents running without a break.${link}\n\nBotBricks` });
      await markReminderSent(pool, c, now); s.remindersSent++;
    }
  });

  await step("subscription_expiry", async () => {
    const lapsed = await expireSubscriptions(pool, now);
    s.expired = lapsed.length;
    for (const l of lapsed) {
      const t = (await pool.query("select name, billing_email, (select name from products where id=$2) as product from tenants where id=$1", [l.tenantId, l.productId])).rows[0];
      if (t?.billing_email) await o.mailer.send({ to: [t.billing_email], subject: `${t.product} plan has ended`,
        text: `Hello ${t.name},\n\nYour ${t.product} plan has ended and ${l.agentsPaused} agent(s) were paused. Your data stays available read-only during the grace period. Renew to resume calling.${link}\n\nBotBricks` }).catch(e => log({ level: "warn", msg: "expiry email failed", err: (e as Error).message }));
    }
  });

  await step("low_balance", async () => {
    for (const c of await selectLowBalanceAlerts(pool)) {
      if (!c.billingEmail) continue;
      await o.mailer.send({ to: [c.billingEmail], subject: "Your BotBricks wallet balance is low",
        text: `Hello ${c.tenantName},\n\nYour wallet balance is ${formatInr(c.balancePaise)} (alert level ${formatInr(c.thresholdPaise)}). Calls stop when it runs out. Top up to keep campaigns running.${link}\n\nBotBricks` });
      await markLowBalanceAlerted(pool, c, now); s.lowBalanceAlerts++;
    }
  });

  await step("bill_reminders", async () => {
    for (const b of await dueBillReminders(pool, now)) {
      if (!b.buyer.email) continue;
      await o.mailer.send({ to: [b.buyer.email], subject: `Payment due: ${b.number}, ${formatInr(b.totalPaise)}`,
        text: `Hello ${b.buyer.name},\n\n${b.title}: ${formatInr(b.totalPaise)} is due (pay by ${b.dueDate}).${link}\n\nBotBricks` });
      await markBillReminded(pool, b.id, now); s.billReminders++;
    }
  });

  await step("scheduled_reports", async () => {
    const r = await runDueReports(pool, { send: m => o.mailer.send({ to: m.to, subject: m.subject, text: m.text, attachments: [m.attachment] }) }, now);
    s.reportsSent = r.sent.length; s.reportsFailed = r.failed.length;
    for (const f of r.failed) s.errors.push({ step: `report:${f.reportId}`, error: f.error });
  });

  await step("retention", async () => { s.retention = await purgeExpiredData(pool, now, o.storage === undefined ? storageEnv() : o.storage); });

  await step("housekeeping", async () => {
    s.housekeeping.oldDeliveries = (await pool.query("delete from webhook_deliveries where status in ('delivered','failed') and created_at < $1", [new Date(now.getTime() - 30 * 86400000)])).rowCount ?? 0;
    s.housekeeping.oldRateWindows = (await pool.query("delete from api_rate_limits where window_start < $1", [new Date(now.getTime() - 86400000)])).rowCount ?? 0;
    await deliverDueWebhooks(pool, { now, log });
  });
  return s;
}
