import { NextResponse } from "next/server";
import { requireCtx } from "@/lib/campaigns/action";
import { UserError, userMessage } from "@/lib/campaigns/common";
import { previewCost } from "@/lib/campaigns/service";

export const dynamic = "force-dynamic";

/** GET ?listId=&tag=&minutes= -> cost estimate for the wizard's review step. Tenant comes from the session. */
export async function GET(req: Request) {
  try {
    const { ctx, db } = await requireCtx();
    const u = new URL(req.url);
    const minutes = Math.min(30, Math.max(0.5, Number(u.searchParams.get("minutes") ?? "2") || 2));
    const est = await previewCost(db, ctx.tenantId, { listId: u.searchParams.get("listId") ?? "", tag: u.searchParams.get("tag") || null, expectedMinutes: minutes }, ctx.branchIds);
    return NextResponse.json(est);
  } catch (e) {
    if (!(e instanceof UserError)) console.error("estimate failed", e);
    return NextResponse.json({ error: userMessage(e) }, { status: e instanceof UserError ? 400 : 500 });
  }
}
