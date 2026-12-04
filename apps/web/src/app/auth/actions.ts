"use server";
import { redirect } from "next/navigation";
import { pool } from "@/lib/db";
import { EMAIL_RE, UserError, cleanName, cleanTaxIdentity, isUuid, normEmail } from "@/lib/auth/common";
import { acceptInvite } from "@/lib/auth/team";
import { provisionTenant, type SignupInput } from "@/lib/auth/tenancy";
import { toAuthUser } from "@/lib/auth/user";
import { supabaseServer } from "@/lib/auth/supabase";
import { clearCookie, guarded, safeNext, setCookie, str } from "@/lib/auth/action";
import { getOptionalUser, IMPERSONATE_COOKIE, TENANT_COOKIE, getSession } from "@/lib/session";

const YEAR = 365 * 24 * 3600;
const baseUrl = () => (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const businessInput = (f: FormData): SignupInput => ({ businessName: str(f, "businessName"), category: str(f, "category"), stateCode: str(f, "stateCode"), gstin: str(f, "gstin"), fullName: str(f, "fullName") });
const q = (p: Record<string, string>) => new URLSearchParams(p).toString();

export async function loginAction(f: FormData) {
  const next = safeNext(f.get("next"));
  return guarded(`/login?${q({ next })}`, async () => {
    const email = normEmail(str(f, "email")); const password = str(f, "password");
    if (!EMAIL_RE.test(email) || !password) throw new UserError("Enter your email and password.");
    const sb = await supabaseServer();
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw new UserError(error.code === "email_not_confirmed" ? "Please confirm your email first. Check your inbox for the link." : "Incorrect email or password.");
    return { to: next };
  });
}

/**
 * Self-serve signup. Existing Supabase users (e.g. teachers from the other app) just sign in with their password and get a
 * new business; nothing of theirs outside BotBricks is touched. New users get an account, then (once confirmed) their business.
 */
export async function signupAction(f: FormData) {
  const next = safeNext(f.get("next"));
  const joining = next.startsWith("/invite/");   // invited people join an existing business; they do not create one
  return guarded(`/signup?${q({ next })}`, async () => {
    const email = normEmail(str(f, "email")); const password = str(f, "password");
    if (!EMAIL_RE.test(email)) throw new UserError("Enter a valid email address.");
    if (password.length < 8) throw new UserError("Choose a password of at least 8 characters.");
    const biz = businessInput(f);
    if (!joining) { await dryRun(biz); }
    const sb = await supabaseServer();
    const finish = async (user: ReturnType<typeof toAuthUser>) => {
      if (joining) return { to: next };
      const { tenantId } = await provisionTenant(pool, user, biz);
      await setCookie(TENANT_COOKIE, tenantId, YEAR);
      return { to: "/" };
    };
    const signedIn = await sb.auth.signInWithPassword({ email, password });
    if (!signedIn.error && signedIn.data.user) return finish(toAuthUser(signedIn.data.user));
    if (signedIn.error?.code === "email_not_confirmed") throw new UserError("This email is waiting for confirmation. Check your inbox for the link, then sign in.");
    const meta = { full_name: biz.fullName || undefined, ...(joining ? {} : { bb_signup: { businessName: biz.businessName, category: biz.category, stateCode: biz.stateCode, gstin: biz.gstin || null } }) };
    const { data, error } = await sb.auth.signUp({ email, password, options: { data: meta, emailRedirectTo: `${baseUrl()}/auth/callback?${q({ next })}` } });
    if (error) throw new UserError(error.message.toLowerCase().includes("password") ? error.message : "We could not create the account. Please try again.");
    if (data.session && data.user) return finish(toAuthUser(data.user));
    // No session: email confirmation required, or the address already has an account with another password (indistinguishable on purpose).
    return { to: "/login", ok: "If this is a new account, we have sent a confirmation link to your email. If you already use this address (for example on another app), sign in with your existing password instead." };
  });
}

/** Validate the business details (without writing anything) before creating an auth user. */
async function dryRun(b: SignupInput) {
  cleanName(b.businessName, "Business name"); cleanTaxIdentity(b.stateCode, b.gstin);
  const cat = await pool.query("select 1 from business_categories where hidden=false and (slug=$1 or id::text=$1)", [b.category]);
  if (!cat.rowCount) throw new UserError("Choose a business category.");
}

export async function onboardingAction(f: FormData) {
  return guarded("/onboarding", async () => {
    const user = await getOptionalUser();
    if (!user) redirect("/login?next=/onboarding");
    const { tenantId } = await provisionTenant(pool, user, businessInput(f));
    await setCookie(TENANT_COOKIE, tenantId, YEAR);
    return { to: "/" };
  });
}

export async function forgotPasswordAction(f: FormData) {
  return guarded("/forgot-password", async () => {
    const email = normEmail(str(f, "email"));
    if (!EMAIL_RE.test(email)) throw new UserError("Enter a valid email address.");
    const sb = await supabaseServer();
    await sb.auth.resetPasswordForEmail(email, { redirectTo: `${baseUrl()}/auth/callback?${q({ next: "/reset-password" })}` });
    return { ok: "If that email has an account, a reset link is on its way." };   // same answer either way
  });
}

export async function resetPasswordAction(f: FormData) {
  return guarded("/reset-password", async () => {
    const pw = str(f, "password");
    if (pw.length < 8) throw new UserError("Choose a password of at least 8 characters.");
    if (pw !== str(f, "confirm")) throw new UserError("The two passwords do not match.");
    const sb = await supabaseServer();
    const { data } = await sb.auth.getUser();
    if (!data.user) throw new UserError("This reset link has expired. Request a new one.");
    const { error } = await sb.auth.updateUser({ password: pw });
    if (error) throw new UserError(error.message);
    return { to: "/", ok: "Password updated." };
  });
}

export async function logoutAction() {
  const sb = await supabaseServer();
  await sb.auth.signOut();
  await clearCookie(TENANT_COOKIE); await clearCookie(IMPERSONATE_COOKIE);
  redirect("/login");
}

/** Tenant switcher. The id is validated against the user's own memberships. */
export async function switchTenantAction(f: FormData) {
  const s = await getSession();
  const id = str(f, "tenantId");
  if (isUuid(id) && s.tenants.some(t => t.id === id)) { await setCookie(TENANT_COOKIE, id, YEAR); await clearCookie(IMPERSONATE_COOKIE); }
  redirect(safeNext(f.get("next")));
}

export async function acceptInviteAction(f: FormData) {
  const token = str(f, "token");
  return guarded(`/invite/${encodeURIComponent(token)}`, async () => {
    const user = await getOptionalUser();
    if (!user) redirect(`/login?${q({ next: `/invite/${token}` })}`);
    const { tenantId } = await acceptInvite(pool, user, token);
    await setCookie(TENANT_COOKIE, tenantId, YEAR);
    return { to: "/", ok: "Welcome to the team." };
  });
}

/** "Continue with Google": Supabase sends the person to Google, then back to /auth/callback. New people finish setup at /onboarding. */
export async function googleAction(f: FormData) {
  const next = safeNext(f.get("next"));
  const sb = await supabaseServer();
  const { data, error } = await sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${baseUrl()}/auth/callback?${q({ next })}` } });
  if (error || !data.url) redirect(`/login?${q({ next, error: "Google sign-in is not available right now. Please use your email and password." })}`);
  redirect(data.url);
}
