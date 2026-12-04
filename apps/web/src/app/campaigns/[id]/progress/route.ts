import { NextResponse } from "next/server";
import { requireCtx } from "@/lib/campaigns/action";
import { isUuid } from "@/lib/campaigns/common";
import { getProgress } from "@/lib/campaigns/service";

export const dynamic = "force-dynamic";

/** Live progress for the campaign page (polled). Scoped to the session's tenant. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { ctx, db } = await requireCtx();
  if (!isUuid(id)) return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
  const p = await getProgress(db, ctx.tenantId, id, ctx.branchIds);
  return p ? NextResponse.json(p) : NextResponse.json({ error: "Campaign not found." }, { status: 404 });
}
