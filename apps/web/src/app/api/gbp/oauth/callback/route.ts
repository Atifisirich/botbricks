import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { UserError, exchangeCode, oauthConfigFromEnv, refreshLocations, saveGoogleConnection, tokenKeyFromEnv, verifyState } from "@botbricks/gbp";
import { pool } from "@/lib/db";
import { getSession, requireWrite } from "@/lib/session";
import { GBP_NONCE_COOKIE, gbpAccess, gbpDeps } from "@/lib/gbp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const to = (req: Request, k: "ok" | "error", msg: string) => {
  const res = NextResponse.redirect(new URL(`/settings/integrations/google?${k}=${encodeURIComponent(msg)}`, req.url));
  res.cookies.set(GBP_NONCE_COOKIE, "", { path: "/api/gbp/oauth", maxAge: 0 });
  return res;
};
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/**
 * Google redirects here after consent. The state must carry a valid HMAC, be unexpired, match the signed-in user AND tenant,
 * and match the nonce cookie set by /start (so a link from someone else cannot attach their Google account to this tenant).
 */
export async function GET(req: Request) {
  const s = await getSession();
  const u = new URL(req.url);
  if (u.searchParams.get("error")) return to(req, "error", u.searchParams.get("error") === "access_denied" ? "Google access was not granted." : "Google sign-in failed. Please try again.");
  const code = u.searchParams.get("code"), state = u.searchParams.get("state");
  const cfg = oauthConfigFromEnv();
  if (!code || !state || !cfg) return to(req, "error", "Google sign-in failed. Please try again.");
  let key: Buffer;
  try { key = tokenKeyFromEnv(); } catch { return to(req, "error", "Secure token storage is not configured on this server (GBP_TOKEN_KEY)."); }
  const st = verifyState(state, key);
  const nonce = (await cookies()).get(GBP_NONCE_COOKIE)?.value ?? "";
  if (!st || st.t !== s.tenantId || st.u !== s.userId || !nonce || !same(nonce, st.n)) return to(req, "error", "That Google sign-in link expired or was not started here. Please connect again.");
  try {
    requireWrite(s);
    if (!(await gbpAccess(s.tenantId)).ok) throw new UserError("Google Business Profile agents are not enabled for your business.");
    const t = await exchangeCode(cfg, code);
    const ctx = { tenantId: s.tenantId, userId: s.userId, role: s.role, branchIds: s.branchIds };
    await saveGoogleConnection(pool, ctx, { accessToken: t.accessToken, refreshToken: t.refreshToken!, expiresAt: t.expiresAt, scope: t.scope, email: t.idEmail });
    try {
      const n = await refreshLocations(pool, ctx, gbpDeps());
      return to(req, "ok", `Google connected. ${n} ${n === 1 ? "listing" : "listings"} found: map each one to a branch and an agent below.`);
    } catch (e) {
      console.error("gbp: listing locations failed", e);
      return to(req, "error", `Google connected, but listing your locations failed: ${(e as Error).message}. If Google has not approved Business Profile API access for this app yet, this is expected.`);
    }
  } catch (e) {
    if (!(e instanceof UserError)) console.error("gbp oauth callback failed", e);
    return to(req, "error", e instanceof Error && (e.name === "UserError" || e.name === "GbpApiError") ? e.message : "Connecting Google failed. Please try again.");
  }
}
