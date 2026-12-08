import { callLog, callLogCsv, parseCostParams } from "@/lib/billing/call-costs";
import { errorResponse, requirePlatformAdmin } from "@/lib/billing/deps";

export const dynamic = "force-dynamic";

/** CSV of every call's cost for the chosen dates. Super admin only. */
export async function GET(req: Request) {
  try {
    await requirePlatformAdmin();
    const range = parseCostParams(Object.fromEntries(new URL(req.url).searchParams.entries()));
    const csv = callLogCsv(await callLog(range, 50_000));
    return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="call-costs-${range.from}-to-${range.to}.csv"`, "Cache-Control": "private, no-store" } });
  } catch (e) { return errorResponse(e); }
}
