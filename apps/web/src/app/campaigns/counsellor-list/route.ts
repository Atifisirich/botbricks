import { NextResponse } from "next/server";
import { requireCtx } from "@/lib/campaigns/action";
import { UserError, audit, isUuid, userMessage } from "@/lib/campaigns/common";
import { counsellorWorkbook, loadLeadLists } from "@/lib/dashboards/counsellor-list";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** The counsellors' call list as an Excel file: one campaign (?campaign=). Same export switch and audit log as Results. */
export async function GET(req: Request) {
  try {
    const { ctx, db } = await requireCtx();
    const t = (await db.query("select name, exports_enabled from tenants where id=$1", [ctx.tenantId])).rows[0];
    if (!t?.exports_enabled) throw new UserError("Exports are turned off for your account. Ask your administrator or BotBricks support to enable them.");
    const id = new URL(req.url).searchParams.get("campaign") ?? "";
    const found = isUuid(id) ? await loadLeadLists(db, ctx.tenantId, id, ctx.branchIds) : null;
    if (!found) throw new UserError("We could not find that campaign.");
    const rows = found.lists.reduce((n, l) => n + l.leads.length, 0);
    await audit(db, ctx, "results.export", "campaign", id, { format: "xlsx", list: "counsellor", rows });
    const slug = found.campaign.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "campaign";
    const name = `call-list-${slug}-${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date())}.xlsx`;
    return new NextResponse(new Uint8Array(await counsellorWorkbook(found.lists, `${String(t.name)} · ${found.campaign}`)), { headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" } });
  } catch (e) {
    if (!(e instanceof UserError)) console.error("counsellor list failed", e);
    return NextResponse.json({ error: userMessage(e) }, { status: e instanceof UserError ? 400 : 500 });
  }
}
