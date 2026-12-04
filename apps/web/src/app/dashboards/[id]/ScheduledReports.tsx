import { Flash, btn, card, input, istDateTime, label } from "@/lib/campaigns/ui";
import { MAX_REPORTS_PER_DASHBOARD, eligibleRecipients, listReports } from "@/lib/dashboards/reports";
import { pool } from "@/lib/db";
import { deleteReportAction, scheduleReportAction } from "./report-actions";

/** "Email this dashboard" section: list, add and remove daily/weekly PDF schedules. Server component. */
export default async function ScheduledReports({ tenantId, dashboardId, canEdit, flash }: { tenantId: string; dashboardId: string; canEdit: boolean; flash?: { ok?: string; error?: string } }) {
  const [reports, people] = await Promise.all([listReports(pool, tenantId, dashboardId), canEdit ? eligibleRecipients(pool, tenantId, dashboardId) : Promise.resolve([])]);
  const full = reports.length >= MAX_REPORTS_PER_DASHBOARD;
  return (
    <section id="reports" aria-labelledby="reports-h" className="mt-10">
      <h2 id="reports-h" className="text-lg font-medium">Email this dashboard</h2>
      <p className="mb-3 text-sm text-slate-600">A PDF snapshot is emailed after 8:00 AM IST. People limited to some branches only receive figures for their own branches.</p>
      <Flash {...(flash ?? {})} />
      {reports.length === 0 ? <p className="text-sm text-slate-500">No scheduled emails yet.</p> : (
        <ul className="space-y-2">{reports.map(r => (
          <li key={r.id} className={`${card} flex flex-wrap items-start justify-between gap-3`}>
            <div className="min-w-0 text-sm">
              <div className="font-medium">{r.cadence === "daily" ? "Every day" : "Every week"}</div>
              <div className="text-slate-600">To {r.recipients.length ? r.recipients.map(p => p.name).join(", ") : "nobody (recipients have left)"}</div>
              <div className="text-xs text-slate-500">{r.lastSentAt ? `Last sent ${istDateTime(r.lastSentAt)}` : "Not sent yet"}{r.createdByName ? ` · set up by ${r.createdByName}` : ""}</div>
            </div>
            {canEdit && <form action={deleteReportAction}><input type="hidden" name="dashboardId" value={dashboardId} /><input type="hidden" name="reportId" value={r.id} /><button className="text-sm text-red-700 hover:underline">Remove</button></form>}
          </li>))}</ul>)}
      {canEdit && !full && people.length > 0 && (
        <form action={scheduleReportAction} className={`${card} mt-4`}>
          <h3 className="mb-2 font-medium">Schedule an email</h3>
          <input type="hidden" name="dashboardId" value={dashboardId} />
          <label className={label} htmlFor="cadence">How often</label>
          <select id="cadence" name="cadence" className={`${input} sm:w-48`} defaultValue="weekly"><option value="daily">Every day</option><option value="weekly">Every week</option></select>
          <fieldset className="mt-3"><legend className={label}>Send to</legend>
            <div className="grid gap-1 sm:grid-cols-2">{people.map(p => (
              <label key={p.userId} className="flex items-center gap-2 text-sm"><input type="checkbox" name="recipients" value={p.userId} /><span>{p.name}{p.name !== p.email && <span className="text-slate-500"> · {p.email}</span>}</span></label>))}</div>
          </fieldset>
          <button className={`${btn} mt-3`}>Schedule</button>
        </form>)}
      {canEdit && full && <p className="mt-3 text-sm text-slate-500">This dashboard has the maximum of {MAX_REPORTS_PER_DASHBOARD} schedules.</p>}
    </section>
  );
}
