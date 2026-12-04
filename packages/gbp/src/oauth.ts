/** Google OAuth 2.0 (web server flow, offline access) for the Business Profile APIs. */
import { GbpApiError, GbpAuthRevokedError } from "./types";

export const GBP_SCOPE = "https://www.googleapis.com/auth/business.manage";
export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
export const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";

export interface OAuthConfig { clientId: string; clientSecret: string; redirectUri: string; fetch?: typeof fetch }
export interface TokenSet { accessToken: string; refreshToken?: string; expiresAt: Date; scope?: string }

/** null when GOOGLE_GBP_CLIENT_ID / _SECRET are not set (the UI then offers only the mock provider). */
export function oauthConfigFromEnv(env: Record<string, string | undefined> = process.env, fetchImpl?: typeof fetch): OAuthConfig | null {
  const clientId = env.GOOGLE_GBP_CLIENT_ID?.trim(), clientSecret = env.GOOGLE_GBP_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  const base = (env.APP_BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
  return { clientId, clientSecret, redirectUri: env.GOOGLE_GBP_REDIRECT_URL?.trim() || `${base}/api/gbp/oauth/callback`, fetch: fetchImpl };
}

/** Consent URL. access_type=offline + prompt=consent so Google always returns a refresh token. */
export function buildAuthUrl(cfg: OAuthConfig, state: string, loginHint?: string): string {
  const u = new URL(GOOGLE_AUTH_URL);
  u.searchParams.set("client_id", cfg.clientId);
  u.searchParams.set("redirect_uri", cfg.redirectUri);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", `openid email ${GBP_SCOPE}`);
  u.searchParams.set("access_type", "offline");
  u.searchParams.set("prompt", "consent");
  u.searchParams.set("include_granted_scopes", "true");
  u.searchParams.set("state", state);
  if (loginHint) u.searchParams.set("login_hint", loginHint);
  return u.toString();
}

async function tokenRequest(cfg: OAuthConfig, params: Record<string, string>, now: Date): Promise<TokenSet & { idEmail?: string }> {
  const f = cfg.fetch ?? fetch;
  const res = await f(GOOGLE_TOKEN_URL, { method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, ...params }).toString() });
  let b: any = {};
  try { b = await res.json(); } catch { /* ignore */ }
  if (!res.ok) {
    if (b?.error === "invalid_grant") throw new GbpAuthRevokedError();
    throw new GbpApiError(`Google token endpoint: ${String(b?.error_description ?? b?.error ?? `HTTP ${res.status}`).slice(0, 200)}`, res.status, b?.error);
  }
  if (typeof b.access_token !== "string") throw new GbpApiError("Google token endpoint returned no access token", 502);
  return { accessToken: b.access_token, refreshToken: typeof b.refresh_token === "string" ? b.refresh_token : undefined,
    expiresAt: new Date(now.getTime() + Math.max(60, Number(b.expires_in) || 3600) * 1000), scope: typeof b.scope === "string" ? b.scope : undefined,
    idEmail: emailFromIdToken(b.id_token) };
}

/** Exchange the authorization code from the callback. Refuses a grant that lacks the business.manage scope. */
export async function exchangeCode(cfg: OAuthConfig, code: string, now = new Date()) {
  const t = await tokenRequest(cfg, { code, grant_type: "authorization_code", redirect_uri: cfg.redirectUri }, now);
  if (t.scope && !t.scope.split(/\s+/).includes(GBP_SCOPE)) throw new GbpApiError("Google did not grant Business Profile access. Tick the permission on the consent screen and try again.", 403, "scope_missing");
  if (!t.refreshToken) throw new GbpApiError("Google did not return a refresh token. Remove BotBricks from your Google account's third-party access and connect again.", 400, "no_refresh_token");
  return t;
}

export async function refreshAccessToken(cfg: OAuthConfig, refreshToken: string, now = new Date()): Promise<TokenSet> {
  const t = await tokenRequest(cfg, { refresh_token: refreshToken, grant_type: "refresh_token" }, now);
  return { accessToken: t.accessToken, expiresAt: t.expiresAt, scope: t.scope, refreshToken: t.refreshToken };
}

/** Best effort: tells Google to drop the grant on disconnect. */
export async function revokeToken(token: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try { const r = await fetchImpl(GOOGLE_REVOKE_URL, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }).toString(), signal: AbortSignal.timeout(10_000) }); return r.ok; }
  catch { return false; }
}

/** The id_token came straight from Google's token endpoint over TLS, so reading its email claim without re-verifying the signature is fine (display only). */
function emailFromIdToken(idToken: unknown): string | undefined {
  if (typeof idToken !== "string") return undefined;
  try { const p = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")); return typeof p.email === "string" ? p.email : undefined; } catch { return undefined; }
}

/** Is a cached access token still usable for at least `skewSec`? */
export const tokenFresh = (expiresAt: Date | null | undefined, now = new Date(), skewSec = 120) => !!expiresAt && expiresAt.getTime() - now.getTime() > skewSec * 1000;
