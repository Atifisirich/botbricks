"use server";
import { revokeToken, connectMock, disconnect, refreshLocations, updateLocation, syncTenantNow } from "@botbricks/gbp";
import { guarded, requireCtx } from "@/lib/campaigns/action";
import { friendly, gbpAccess, gbpDeps, toGbpCtx } from "@/lib/gbp";
import { UserError } from "@/lib/campaigns/common";

const BACK = "/settings/integrations/google";
const str = (f: FormData, k: string) => String(f.get(k) ?? "");

async function gctx() {
  const { ctx, db } = await requireCtx();
  if (!(await gbpAccess(ctx.tenantId)).ok) throw new UserError("Google Business Profile agents are not enabled for your business.");
  return { ctx: toGbpCtx(ctx), db };
}

export async function connectMockAction() {
  return guarded(BACK, () => friendly(async () => {
    const { ctx, db } = await gctx();
    await connectMock(db, ctx);
    const n = await refreshLocations(db, ctx, gbpDeps());
    return { ok: `Sample Google account connected with ${n} listings. Map them below.` };
  }));
}
export async function refreshLocationsAction() {
  return guarded(BACK, () => friendly(async () => { const { ctx, db } = await gctx(); const n = await refreshLocations(db, ctx, gbpDeps()); return { ok: `${n} ${n === 1 ? "listing" : "listings"} found.` }; }));
}
export async function disconnectAction() {
  return guarded(BACK, () => friendly(async () => {
    const { ctx, db } = await gctx();
    const { refreshToken } = await disconnect(db, ctx);
    if (refreshToken) await revokeToken(refreshToken);
    return { ok: "Google Business Profile disconnected. Reviews and posts already in BotBricks are kept." };
  }));
}
export async function saveLocationAction(f: FormData) {
  return guarded(BACK, () => friendly(async () => {
    const { ctx, db } = await gctx();
    await updateLocation(db, ctx, str(f, "id"), { branchId: str(f, "branchId") || null, agentId: str(f, "agentId") || null, enabled: f.get("enabled") === "on", autoPublishPositive: f.get("autoPublish") === "on" });
    return { ok: "Listing saved." };
  }));
}
export async function syncNowAction() {
  return guarded(BACK, () => friendly(async () => {
    const { ctx, db } = await gctx();
    const r = await syncTenantNow(db, ctx, gbpDeps());
    return { ok: `Sync finished: ${r.created} new ${r.created === 1 ? "review" : "reviews"}${r.autoPublished ? `, ${r.autoPublished} auto-published` : ""}${r.errors ? `, ${r.errors} listing(s) had errors` : ""}.` };
  }));
}
