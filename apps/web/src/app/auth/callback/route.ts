import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { pool } from "@/lib/db";
import { safeNext } from "@/lib/auth/action";
import { supabaseServer } from "@/lib/auth/supabase";
import { provisionTenant } from "@/lib/auth/tenancy";
import { toAuthUser } from "@/lib/auth/user";
import { TENANT_COOKIE } from "@/lib/session";

/** Email links (signup confirmation, password recovery) land here: establish the session, then finish a pending signup. */
export async function GET(req: NextRequest) {
  const { searchParams, origin } = req.nextUrl;
  const next = safeNext(searchParams.get("next"));
  const sb = await supabaseServer();
  const code = searchParams.get("code"), tokenHash = searchParams.get("token_hash"), type = searchParams.get("type") as EmailOtpType | null;
  let ok = false;
  if (code) ok = !(await sb.auth.exchangeCodeForSession(code)).error;
  else if (tokenHash && type) ok = !(await sb.auth.verifyOtp({ type, token_hash: tokenHash })).error;
  if (!ok) return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent("That link is invalid or has expired. Please sign in or request a new one.")}`);

  const res = NextResponse.redirect(`${origin}${next}`);
  const { data } = await sb.auth.getUser();
  const user = data.user && toAuthUser(data.user);
  const pending = (user?.metadata?.bb_signup ?? null) as { businessName?: string; category?: string; stateCode?: string; gstin?: string | null } | null;
  if (user?.emailConfirmed && pending?.businessName) {
    const has = await pool.query("select 1 from memberships where user_id=$1 limit 1", [user.id]);
    if (!has.rowCount) {
      try {
        const { tenantId } = await provisionTenant(pool, user, { businessName: pending.businessName, category: pending.category ?? "", stateCode: pending.stateCode ?? "", gstin: pending.gstin, fullName: user.fullName });
        res.cookies.set(TENANT_COOKIE, tenantId, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 365 * 24 * 3600 });
      } catch (e) { console.error("deferred signup provisioning failed", e); return NextResponse.redirect(`${origin}/onboarding`); }
    }
  }
  return res;
}
