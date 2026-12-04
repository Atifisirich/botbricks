import { describe, it, expect } from "vitest";
import { randomBytes } from "node:crypto";
import {
  GBP_SCOPE, GbpAuthRevokedError, buildAuthUrl, decryptSecret, encryptSecret, exchangeCode, oauthConfigFromEnv, parseTokenKey, refreshAccessToken, signState, tokenFresh, verifyState,
} from "../src";

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const NOW = new Date("2026-12-04T06:00:00Z");

describe("oauth config + consent URL", () => {
  it("is null without client credentials and derives the redirect from APP_BASE_URL", () => {
    expect(oauthConfigFromEnv({})).toBeNull();
    expect(oauthConfigFromEnv({ GOOGLE_GBP_CLIENT_ID: "id", GOOGLE_GBP_CLIENT_SECRET: "s", APP_BASE_URL: "https://app.example.com/" })!.redirectUri).toBe("https://app.example.com/api/gbp/oauth/callback");
    expect(oauthConfigFromEnv({ GOOGLE_GBP_CLIENT_ID: "id", GOOGLE_GBP_CLIENT_SECRET: "s", GOOGLE_GBP_REDIRECT_URL: "https://x.example/cb" })!.redirectUri).toBe("https://x.example/cb");
  });
  it("asks for offline access + consent and the business.manage scope", () => {
    const u = new URL(buildAuthUrl({ clientId: "cid", clientSecret: "x", redirectUri: "https://app.example.com/cb" }, "st"));
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ client_id: "cid", redirect_uri: "https://app.example.com/cb", response_type: "code", access_type: "offline", prompt: "consent", state: "st" });
    expect(u.searchParams.get("scope")!.split(" ")).toContain(GBP_SCOPE);
    expect(u.toString()).not.toContain("x&");   // secret never in the URL
  });
});

describe("token exchange and refresh (mocked fetch)", () => {
  const idToken = `h.${Buffer.from(JSON.stringify({ email: "owner@example.com" })).toString("base64url")}.s`;
  it("exchanges the code with a form POST and returns tokens + email", async () => {
    let body = "", url = "";
    const f = (async (u: any, i: any) => { url = String(u); body = i.body; return json({ access_token: "at", refresh_token: "rt", expires_in: 3599, scope: `openid email ${GBP_SCOPE}`, id_token: idToken }); }) as typeof fetch;
    const t = await exchangeCode({ clientId: "cid", clientSecret: "sec", redirectUri: "https://app/cb", fetch: f }, "code-1", NOW);
    expect(url).toBe("https://oauth2.googleapis.com/token");
    expect(Object.fromEntries(new URLSearchParams(body))).toEqual({ client_id: "cid", client_secret: "sec", code: "code-1", grant_type: "authorization_code", redirect_uri: "https://app/cb" });
    expect(t).toMatchObject({ accessToken: "at", refreshToken: "rt", idEmail: "owner@example.com" });
    expect(t.expiresAt.toISOString()).toBe("2026-12-04T06:59:59.000Z");
  });
  it("rejects a grant without the Business Profile scope or without a refresh token", async () => {
    const cfg = (b: unknown) => ({ clientId: "c", clientSecret: "s", redirectUri: "https://a/cb", fetch: (async () => json(b)) as typeof fetch });
    await expect(exchangeCode(cfg({ access_token: "a", refresh_token: "r", scope: "openid email" }), "c")).rejects.toThrow(/did not grant Business Profile access/);
    await expect(exchangeCode(cfg({ access_token: "a", scope: GBP_SCOPE }), "c")).rejects.toThrow(/refresh token/);
  });
  it("refreshes an access token", async () => {
    let body = "";
    const f = (async (_u: any, i: any) => { body = i.body; return json({ access_token: "new-at", expires_in: 3600, scope: GBP_SCOPE }); }) as typeof fetch;
    const t = await refreshAccessToken({ clientId: "c", clientSecret: "s", redirectUri: "r", fetch: f }, "rt-1", NOW);
    expect(new URLSearchParams(body).get("grant_type")).toBe("refresh_token"); expect(new URLSearchParams(body).get("refresh_token")).toBe("rt-1");
    expect(t.accessToken).toBe("new-at"); expect(t.refreshToken).toBeUndefined();
    expect(tokenFresh(t.expiresAt, NOW)).toBe(true);
    expect(tokenFresh(new Date(NOW.getTime() + 60_000), NOW)).toBe(false);   // inside the 2-minute skew
    expect(tokenFresh(null, NOW)).toBe(false);
  });
  it("invalid_grant means the tenant must reconnect", async () => {
    const f = (async () => json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, 400)) as typeof fetch;
    await expect(refreshAccessToken({ clientId: "c", clientSecret: "s", redirectUri: "r", fetch: f }, "rt")).rejects.toBeInstanceOf(GbpAuthRevokedError);
  });
});

describe("token encryption (AES-256-GCM, tenant-bound)", () => {
  const key = randomBytes(32);
  it("round-trips and binds to the tenant", () => {
    const blob = encryptSecret("1//refresh-token", key, "tenant-a");
    expect(blob.startsWith("v1:")).toBe(true); expect(blob).not.toContain("refresh");
    expect(decryptSecret(blob, key, "tenant-a")).toBe("1//refresh-token");
    expect(() => decryptSecret(blob, key, "tenant-b")).toThrow();                 // copied to another tenant's row
    expect(() => decryptSecret(blob, randomBytes(32), "tenant-a")).toThrow();     // wrong key
    const raw = Buffer.from(blob.slice(3), "base64"); raw[raw.length - 1]! ^= 1;
    expect(() => decryptSecret("v1:" + raw.toString("base64"), key, "tenant-a")).toThrow();   // tampered
    expect(encryptSecret("x", key, "t")).not.toBe(encryptSecret("x", key, "t"));    // random IV
  });
  it("parses base64 or hex keys and refuses bad ones", () => {
    expect(parseTokenKey(key.toString("base64")).equals(key)).toBe(true);
    expect(parseTokenKey(key.toString("hex")).equals(key)).toBe(true);
    expect(() => parseTokenKey("")).toThrow(/GBP_TOKEN_KEY is not set/);
    expect(() => parseTokenKey(randomBytes(16).toString("base64"))).toThrow(/32 bytes/);
  });
  it("signs and verifies the OAuth state", () => {
    const s = signState({ t: "tenant", u: "user", n: "nonce", exp: NOW.getTime() + 600_000 }, key);
    expect(verifyState(s, key, NOW.getTime())).toMatchObject({ t: "tenant", u: "user", n: "nonce" });
    expect(verifyState(s, key, NOW.getTime() + 700_000)).toBeNull();               // expired
    expect(verifyState(s.replace(/.$/, c => (c === "A" ? "B" : "A")), key, NOW.getTime())).toBeNull();   // forged signature
    expect(verifyState(s, randomBytes(32), NOW.getTime())).toBeNull();
    expect(verifyState("garbage", key)).toBeNull();
  });
});
