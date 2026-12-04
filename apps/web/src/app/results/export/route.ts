import { NextResponse } from "next/server";
import { requireCtx } from "@/lib/campaigns/action";
import { UserError, userMessage } from "@/lib/campaigns/common";
import { exportResults, type ResultFilters, type Scope } from "@/lib/results/queries";

export const dynamic = "force-dynamic";

/** GET ?campaign=<id> | ?agent=<id> &format=csv|xlsx &filters. Scope is checked against the session's tenant; exports are audit-logged. */
export async function GET(req: Request) {
  try {
    const { ctx, db } = await requireCtx();
    const u = new URL(req.url).searchParams;
    const campaign = u.get("campaign"), agent = u.get("agent");
    const scope: Scope | null = campaign ? { campaignId: campaign } : agent ? { agentId: agent } : null;
    if (!scope) throw new UserError("Choose an agent or campaign to export.");
    const a = u.get("actioned");
    const f: ResultFilters = { outcome: u.get("outcome") || undefined, status: u.get("status") || undefined, q: u.get("q") || undefined, from: u.get("from") || undefined, to: u.get("to") || undefined,
      actioned: a === "open" || a === "done" ? a : undefined, assignedTo: u.get("assignedTo") || undefined };
    const out = await exportResults(db, ctx, scope, f, u.get("format") === "xlsx" ? "xlsx" : "csv");
    return new NextResponse(new Uint8Array(out.body), { headers: { "Content-Type": out.contentType, "Content-Disposition": `attachment; filename="${out.filename}"`, "Cache-Control": "no-store" } });
  } catch (e) {
    if (!(e instanceof UserError)) console.error("export failed", e);
    return NextResponse.json({ error: userMessage(e) }, { status: e instanceof UserError ? 400 : 500 });
  }
}
