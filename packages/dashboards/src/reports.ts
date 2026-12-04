import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { parseWidgetConfig } from "@botbricks/core";
import { istDateString, istParts } from "./dates";
import { runWidgetQuery, type Queryable, type WidgetResult } from "./query";

const HOUR = 3_600_000, DAY = 24 * HOUR;

export interface ReportEmail {
  to: string[]; subject: string; text: string;
  attachment: { filename: string; contentType: "application/pdf"; content: Uint8Array };
}
/** Injectable: the app wires a real mailer; this package never sends email itself. */
export interface ReportSender { send(message: ReportEmail): Promise<void> }

export interface DueReport {
  reportId: string; tenantId: string; dashboardId: string; dashboardName: string; cadence: "daily" | "weekly";
  recipients: { userId: string; email: string }[];
}

/** Daily: once per IST calendar day. Weekly: at least ~7 days since the last send. Nothing goes out before 08:00 IST. */
export function isReportDue(cadence: string, lastSentAt: Date | null, now: Date): boolean {
  const istHour = new Date(now.getTime() + 330 * 60_000).getUTCHours();
  if (cadence !== "daily" && cadence !== "weekly") return false;
  if (istHour < 8) return false;
  if (!lastSentAt) return true;
  if (cadence === "daily") return istDateString(lastSentAt) < istDateString(now);
  if (cadence === "weekly") return now.getTime() - lastSentAt.getTime() >= 7 * DAY - HOUR;
  return false;
}

/** Recipients are filtered to current members of the report's own tenant, so a stale/forged uuid cannot leak a snapshot. */
export async function selectDueReports(db: Queryable, now: Date = new Date()): Promise<DueReport[]> {
  const rows = (await db.query(
    `select sr.id, sr.tenant_id, sr.dashboard_id, sr.cadence, sr.recipients, sr.last_sent_at, d.name as dashboard_name
       from scheduled_reports sr join dashboards d on d.id = sr.dashboard_id and d.tenant_id = sr.tenant_id`)).rows;
  const out: DueReport[] = [];
  for (const r of rows) {
    if (!isReportDue(r.cadence, r.last_sent_at ? new Date(r.last_sent_at) : null, now)) continue;
    const rec = (await db.query(
      `select m.user_id, p.email from memberships m join profiles p on p.user_id = m.user_id
        where m.tenant_id = $1 and m.user_id = any($2::uuid[]) and p.email is not null`, [r.tenant_id, r.recipients])).rows;
    out.push({ reportId: r.id, tenantId: r.tenant_id, dashboardId: r.dashboard_id, dashboardName: r.dashboard_name, cadence: r.cadence,
      recipients: rec.map(x => ({ userId: x.user_id, email: x.email })) });
  }
  return out;
}

/** Standard PDF fonts only cover Latin-1; other scripts (Hindi/Telugu) degrade to "?" in the PDF. */
const latin = (s: unknown) => String(s ?? "").replace(/[^\x20-\x7E -ÿ]/g, "?");

interface Ctx { doc: PDFDocument; page: PDFPage; y: number; font: PDFFont; bold: PDFFont }
const W = 595, H = 842, M = 40;

function ensure(c: Ctx, need: number) {
  if (c.y - need < M) { c.page = c.doc.addPage([W, H]); c.y = H - M; }
}
function text(c: Ctx, s: string, size = 10, bold = false, x = M) {
  ensure(c, size + 4);
  c.page.drawText(latin(s).slice(0, 110), { x, y: c.y - size, size, font: bold ? c.bold : c.font, color: rgb(0.1, 0.15, 0.25) });
  c.y -= size + 4;
}

function drawResult(c: Ctx, res: WidgetResult) {
  if (res.type === "note") return;
  if (res.type === "recent_calls" || (res.type === "table" && res.rows.length && "agent" in (res.rows[0] ?? {}))) {
    for (const r of res.rows.slice(0, 8)) text(c, `${String(r.at ?? "").slice(0, 16)}  ${r.agent}  ${r.status}  ${r.outcome ?? "-"}  ${r.duration_sec ?? 0}s`, 8);
    return;
  }
  if (res.type === "wallet_meter") {
    const r = (res.rows[0] ?? {}) as Record<string, number>;
    text(c, `Balance: Rs ${((r.balance_paise ?? 0) / 100).toFixed(2)}   Minutes used: ${r.minutes_used ?? 0}   Bundled minutes left: ${r.bundled_minutes_remaining ?? 0}`, 9);
    return;
  }
  if (res.rows.length === 0) { text(c, res.value === null ? "No data" : String(res.value), res.type === "kpi" ? 20 : 10, res.type === "kpi"); return; }
  const rows = res.rows.slice(0, 10) as { label: unknown; value: number | null }[];
  const max = Math.max(1, ...rows.map(r => r.value ?? 0));
  for (const r of rows) {
    ensure(c, 14);
    c.page.drawText(latin(r.label).slice(0, 28), { x: M, y: c.y - 9, size: 9, font: c.font, color: rgb(0.1, 0.15, 0.25) });
    const w = Math.max(1, ((r.value ?? 0) / max) * 260);
    c.page.drawRectangle({ x: M + 170, y: c.y - 10, width: w, height: 9, color: rgb(0.2, 0.45, 0.8) });
    c.page.drawText(String(r.value ?? 0), { x: M + 180 + w, y: c.y - 9, size: 9, font: c.font, color: rgb(0.1, 0.15, 0.25) });
    c.y -= 14;
  }
}

export async function renderDashboardSnapshotPdf(db: Queryable, tenantId: string, dashboardId: string, opts: { now?: Date } = {}): Promise<{ pdf: Uint8Array; filename: string; dashboardName: string }> {
  const now = opts.now ?? new Date();
  const d = (await db.query("select id, name, agent_id, branch_id from dashboards where id = $1 and tenant_id = $2", [dashboardId, tenantId])).rows[0];
  if (!d) throw new Error("Dashboard not found for this tenant");
  const widgets = (await db.query("select config, layout from dashboard_widgets where dashboard_id = $1 and tenant_id = $2", [dashboardId, tenantId])).rows
    .sort((a, b) => (a.layout.y - b.layout.y) || (a.layout.x - b.layout.x));
  const doc = await PDFDocument.create();
  const c: Ctx = { doc, page: doc.addPage([W, H]), y: H - M, font: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) };
  text(c, d.name, 18, true);
  text(c, `Snapshot ${istDateString(now)} (IST)`, 9);
  c.y -= 8;
  for (const w of widgets) {
    const cfg = parseWidgetConfig(w.config);
    if (!cfg.success) continue;
    ensure(c, 40);
    text(c, cfg.data.title, 11, true);
    if (cfg.data.type === "note") { text(c, cfg.data.text ?? "", 9); c.y -= 6; continue; }
    try {
      drawResult(c, await runWidgetQuery(db, tenantId, cfg.data, { now, scope: { agentId: d.agent_id ?? undefined, branchId: d.branch_id ?? undefined } }));
    } catch { text(c, "(widget unavailable)", 9); }
    c.y -= 8;
  }
  const date = istParts(now);
  return { pdf: await doc.save(), dashboardName: d.name, filename: `${String(d.name).replace(/[^A-Za-z0-9_-]+/g, "_")}-${date.y}${String(date.m + 1).padStart(2, "0")}${String(date.d).padStart(2, "0")}.pdf` };
}

export interface RunReportsSummary { sent: string[]; skipped: string[]; failed: { reportId: string; error: string }[] }

/** Cron entry: render + hand to the sender for each due report; last_sent_at only advances after a successful send. */
export async function runDueReports(db: Queryable, sender: ReportSender, now: Date = new Date()): Promise<RunReportsSummary> {
  const summary: RunReportsSummary = { sent: [], skipped: [], failed: [] };
  for (const r of await selectDueReports(db, now)) {
    if (r.recipients.length === 0) { summary.skipped.push(r.reportId); continue; }
    try {
      const { pdf, filename, dashboardName } = await renderDashboardSnapshotPdf(db, r.tenantId, r.dashboardId, { now });
      await sender.send({
        to: r.recipients.map(x => x.email), subject: `${dashboardName}: your ${r.cadence} dashboard snapshot`,
        text: `Attached is your ${r.cadence} snapshot of "${dashboardName}".`,
        attachment: { filename, contentType: "application/pdf", content: pdf },
      });
      await db.query("update scheduled_reports set last_sent_at = $1 where id = $2 and tenant_id = $3", [now.toISOString(), r.reportId, r.tenantId]);
      summary.sent.push(r.reportId);
    } catch (e) { summary.failed.push({ reportId: r.reportId, error: (e as Error).message }); }
  }
  return summary;
}
