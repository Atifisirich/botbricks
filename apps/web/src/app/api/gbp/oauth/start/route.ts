import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { buildAuthUrl, canManageConnection, oauthConfigFromEnv, signState, tokenKeyFromEnv } from "@botbricks/gbp";
import { getSession } from "@/lib/session";
import { GBP_NONCE_COOKIE as NONCE_COOKIE, gbpAccess } from "@/lib/gbp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";


const back = (req: Request, msg: string) => NextResponse.redirect(new URL(`/settings/integrations/google?error=${encodeURIComponent(msg)}`, req.url));

/** Starts Google consent for the CURRENT tenant (tenant admin only). State = HMAC(tenant, user, nonce, 10-minute expiry) + nonce cookie. */
export async function GET(req: Request) {
  const s = await getSession();
  if (!canManageConnection(s.role)) return back(req, "Only a tenant admin can connect Google Business Profile.");
  if (!(await gbpAccess(s.tenantId)).ok) return back(req, "Google Business Profile agents are not enabled for your business.");
  const cfg = oauthConfigFromEnv();
  if (!cfg) return back(req, "Google sign-in is not configured on this server yet.");
  let key: Buffer;
  try { key = tokenKeyFromEnv(); } catch { return back(req, "Secure token storage is not configured on this server (GBP_TOKEN_KEY)."); }
  const nonce = randomBytes(16).toString("base64url");
  const state = signState({ t: s.tenantId, u: s.userId, n: nonce, exp: Date.now() + 10 * 60_000 }, key);
  const res = NextResponse.redirect(buildAuthUrl(cfg, state, s.email || undefined));
  res.cookies.set(NONCE_COOKIE, nonce, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/gbp/oauth", maxAge: 600 });
  return res;
}
