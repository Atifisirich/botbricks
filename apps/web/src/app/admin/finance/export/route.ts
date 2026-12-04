import { csvFor, parseFinanceParams, runFinance } from "@/lib/billing/finance-query";
import { errorResponse, requirePlatformAdmin } from "@/lib/billing/deps";

export const dynamic = "force-dynamic";

/** CSV export of the finance view (same filters as the page). Super admin only. */
export async function GET(req: Request) {
  try {
    await requirePlatformAdmin();
    const sp = Object.fromEntries(new URL(req.url).searchParams.entries());
    const { range, group, from, to } = parseFinanceParams(sp);
    const { grouped } = await runFinance(range, group);
    return new Response(csvFor(grouped, group), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="finance-${group}-${from}-to-${to}.csv"`, "Cache-Control": "private, no-store" } });
  } catch (e) { return errorResponse(e); }
}
