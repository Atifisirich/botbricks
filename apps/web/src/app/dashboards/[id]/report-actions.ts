"use server";
import { guarded, requireCtx } from "@/lib/campaigns/action";
import { createReport, deleteReport } from "@/lib/dashboards/reports";

const back = (f: FormData) => `/dashboards/${String(f.get("dashboardId") ?? "").replace(/[^0-9a-f-]/gi, "")}#reports`;

export async function scheduleReportAction(f: FormData) {
  return guarded(back(f), async () => {
    const { ctx, db } = await requireCtx();
    await createReport(db, ctx, String(f.get("dashboardId") ?? ""), String(f.get("cadence") ?? ""), f.getAll("recipients").map(String));
    return { to: back(f), ok: "Report scheduled. It is emailed as a PDF after 8:00 AM IST." };
  });
}

export async function deleteReportAction(f: FormData) {
  return guarded(back(f), async () => {
    const { ctx, db } = await requireCtx();
    await deleteReport(db, ctx, String(f.get("reportId") ?? ""));
    return { to: back(f), ok: "Schedule removed." };
  });
}
