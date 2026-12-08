import { NextResponse } from "next/server";
import { requireCtx } from "@/lib/campaigns/action";
import { UserError, audit, userMessage } from "@/lib/campaigns/common";
import { getCampaign } from "@/lib/campaigns/service";
import { applyFilter, inBucket, loadPeople, peopleCsv, readFilter } from "@/lib/dashboards/buckets";

export const dynamic = "force-dynamic";

/** The list on screen, as a CSV. Same filters as the page; same export switch and audit log as Results. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { ctx, db } = await requireCtx();
    const t = (await db.query("select exports_enabled from tenants where id=$1", [ctx.tenantId])).rows[0];
    if (!t?.exports_enabled) throw new UserError("Exports are turned off for your account. Ask your administrator or BotBricks support to enable them.");
    const c = await getCampaign(db, ctx.tenantId, id, ctx.branchIds);
    if (!c) throw new UserError("We could not find that campaign.");
    const f = readFilter(Object.fromEntries(new URL(req.url).searchParams));
    const { people, buckets, facets } = await loadPeople(db, ctx.tenantId, c, ctx.branchIds);
    const rows = inBucket(applyFilter(people, f), buckets, f.bucket);
    await audit(db, ctx, "results.export", "campaign", id, { format: "csv", rows: rows.length, bucket: f.bucket ?? null });
    const name = `${String(c.name).replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "campaign"}-${new Date().toISOString().slice(0, 10)}.csv`;
    return new NextResponse(peopleCsv(rows, buckets, facets), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" } });
  } catch (e) {
    if (!(e instanceof UserError)) console.error("campaign export failed", e);
    return NextResponse.json({ error: userMessage(e) }, { status: e instanceof UserError ? 400 : 500 });
  }
}
