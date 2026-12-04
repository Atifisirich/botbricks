import { canSeeDashboard } from "@botbricks/dashboards";
import { UserError, audit, isUuid, type Ctx, type Db } from "../campaigns/common";
import { assertVisible } from "./store";

/**
 * Scheduled email reports for one dashboard (sent by the daily cron as a PDF; see runDueReports in @botbricks/dashboards).
 * Recipients must be members of this tenant who can see the dashboard; each one receives data from their own branches only.
 */
export const REPORT_CADENCES = ["daily", "weekly"] as const;
export type Cadence = (typeof REPORT_CADENCES)[number];
export const MAX_REPORTS_PER_DASHBOARD = 5;
export const MAX_RECIPIENTS = 50;

export interface Recipient { userId: string; name: string; email: string }
export interface ReportRow { id: string; cadence: Cadence; recipients: Recipient[]; lastSentAt: Date | null; createdAt: Date; createdByName: string | null }

async function dashboardScope(db: Db, tenantId: string, dashboardId: string) {
  return (await db.query(`select d.branch_id, d.agent_id, ag.branch_id as agent_branch_id from dashboards d
    left join agents ag on ag.id = d.agent_id and ag.tenant_id = d.tenant_id where d.id = $1 and d.tenant_id = $2`, [dashboardId, tenantId])).rows[0] as
    { branch_id: string | null; agent_id: string | null; agent_branch_id: string | null } | undefined;
}

/** Members (with an email address) who may receive this dashboard. */
export async function eligibleRecipients(db: Db, tenantId: string, dashboardId: string): Promise<Recipient[]> {
  const d = await dashboardScope(db, tenantId, dashboardId);
  if (!d) return [];
  const rows = (await db.query(`select m.user_id, m.branch_ids, p.email, coalesce(nullif(p.full_name, ''), p.email) as name
    from memberships m join profiles p on p.user_id = m.user_id where m.tenant_id = $1 and p.email is not null order by 4`, [tenantId])).rows;
  return rows.filter(r => canSeeDashboard(r.branch_ids ?? [], d.branch_id, d.agent_branch_id, !!d.agent_id))
    .map(r => ({ userId: r.user_id, name: r.name, email: r.email }));
}

export async function listReports(db: Db, tenantId: string, dashboardId: string): Promise<ReportRow[]> {
  const rows = (await db.query(`select sr.id, sr.cadence, sr.recipients, sr.last_sent_at, sr.created_at, coalesce(nullif(p.full_name, ''), p.email) as created_by_name
    from scheduled_reports sr left join profiles p on p.user_id = sr.created_by where sr.tenant_id = $1 and sr.dashboard_id = $2 order by sr.created_at`, [tenantId, dashboardId])).rows;
  if (!rows.length) return [];
  const ids = [...new Set(rows.flatMap(r => r.recipients as string[]))];
  const people = new Map((await db.query(`select p.user_id, p.email, coalesce(nullif(p.full_name, ''), p.email) as name from profiles p
    join memberships m on m.user_id = p.user_id and m.tenant_id = $1 where p.user_id = any($2::uuid[])`, [tenantId, ids])).rows.map(p => [p.user_id, { userId: p.user_id, name: p.name ?? "", email: p.email ?? "" }]));
  return rows.map(r => ({ id: r.id, cadence: r.cadence, lastSentAt: r.last_sent_at, createdAt: r.created_at, createdByName: r.created_by_name,
    recipients: (r.recipients as string[]).map(id => people.get(id)).filter((x): x is Recipient => !!x) }));
}

function assertEditor(ctx: Ctx) {
  if (ctx.role === "viewer") throw new UserError("Your role is read-only. Ask a tenant admin or agent manager to schedule reports.");
  if (ctx.readOnly) throw new UserError("Your subscription has expired, so your account is read-only until it is renewed.");
}

export async function createReport(db: Db, ctx: Ctx, dashboardId: string, cadence: string, recipientIds: string[]): Promise<string> {
  assertEditor(ctx);
  if (!isUuid(dashboardId)) throw new UserError("That dashboard was not found.");
  try { await assertVisible(db, ctx.tenantId, dashboardId, ctx.branchIds); } catch { throw new UserError("That dashboard was not found."); }
  if (!(REPORT_CADENCES as readonly string[]).includes(cadence)) throw new UserError("Choose daily or weekly.");
  const wanted = [...new Set(recipientIds.filter(isUuid))];
  if (!wanted.length) throw new UserError("Choose at least one person to send it to.");
  if (wanted.length > MAX_RECIPIENTS) throw new UserError(`Send to at most ${MAX_RECIPIENTS} people per schedule.`);
  const allowed = new Set((await eligibleRecipients(db, ctx.tenantId, dashboardId)).map(r => r.userId));
  if (wanted.some(id => !allowed.has(id))) throw new UserError("One of those people cannot see this dashboard, so they cannot receive it.");
  const count = Number((await db.query("select count(*) n from scheduled_reports where tenant_id = $1 and dashboard_id = $2", [ctx.tenantId, dashboardId])).rows[0].n);
  if (count >= MAX_REPORTS_PER_DASHBOARD) throw new UserError(`A dashboard can have at most ${MAX_REPORTS_PER_DASHBOARD} schedules. Remove one first.`);
  const id = (await db.query("insert into scheduled_reports(tenant_id, dashboard_id, cadence, recipients, created_by) values ($1, $2, $3, $4, $5) returning id",
    [ctx.tenantId, dashboardId, cadence, wanted, ctx.userId])).rows[0].id as string;
  await audit(db, ctx, "report.schedule", "dashboard", dashboardId, { reportId: id, cadence, recipients: wanted.length });
  return id;
}

export async function deleteReport(db: Db, ctx: Ctx, reportId: string): Promise<void> {
  assertEditor(ctx);
  if (!isUuid(reportId)) throw new UserError("That schedule was not found.");
  const r = (await db.query("select dashboard_id from scheduled_reports where id = $1 and tenant_id = $2", [reportId, ctx.tenantId])).rows[0];
  if (!r) throw new UserError("That schedule was not found.");
  try { await assertVisible(db, ctx.tenantId, r.dashboard_id, ctx.branchIds); } catch { throw new UserError("That schedule was not found."); }
  await db.query("delete from scheduled_reports where id = $1 and tenant_id = $2", [reportId, ctx.tenantId]);
  await audit(db, ctx, "report.unschedule", "dashboard", r.dashboard_id, { reportId });
}
