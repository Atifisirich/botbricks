import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Per-tenant secret storage (no existing pattern in the repo, so this is it): AES-256-GCM with a 32-byte key from env GBP_TOKEN_KEY
 * (base64 or 64 hex chars). The tenant id is bound in as associated data, so a ciphertext copied to another tenant's row fails to decrypt.
 * Format: "v1:" + base64(iv[12] | tag[16] | ciphertext).
 */
export class TokenKeyError extends Error { constructor(m: string) { super(m); this.name = "TokenKeyError"; } }

export function parseTokenKey(raw: string | undefined): Buffer {
  const v = (raw ?? "").trim();
  if (!v) throw new TokenKeyError("GBP_TOKEN_KEY is not set (32 random bytes, base64). Generate one with: node -e \"console.log(require('crypto').randomBytes(32).toString('base64'))\"");
  const key = /^[0-9a-f]{64}$/i.test(v) ? Buffer.from(v, "hex") : Buffer.from(v, "base64");
  if (key.length !== 32) throw new TokenKeyError("GBP_TOKEN_KEY must decode to exactly 32 bytes");
  return key;
}
export const tokenKeyFromEnv = (env: Record<string, string | undefined> = process.env) => parseTokenKey(env.GBP_TOKEN_KEY);

export function encryptSecret(plain: string, key: Buffer, aad: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv); c.setAAD(Buffer.from(aad, "utf8"));
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return "v1:" + Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}

export function decryptSecret(blob: string, key: Buffer, aad: string): string {
  if (!blob.startsWith("v1:")) throw new TokenKeyError("Unknown secret format");
  const raw = Buffer.from(blob.slice(3), "base64");
  if (raw.length < 29) throw new TokenKeyError("Secret is truncated");
  const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12)); d.setAAD(Buffer.from(aad, "utf8")); d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
}

/** HMAC-signed OAuth `state` (CSRF + binds the callback to the tenant and user who started it). */
export function signState(payload: { t: string; u: string; n: string; exp: number }, key: Buffer): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${createHmac("sha256", key).update(`gbp-state:${body}`).digest("base64url")}`;
}
export function verifyState(state: string, key: Buffer, now = Date.now()): { t: string; u: string; n: string; exp: number } | null {
  const [body, sig] = state.split(".");
  if (!body || !sig) return null;
  const want = createHmac("sha256", key).update(`gbp-state:${body}`).digest("base64url");
  const a = Buffer.from(sig), b = Buffer.from(want);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (typeof p?.t !== "string" || typeof p?.u !== "string" || typeof p?.n !== "string" || typeof p?.exp !== "number" || p.exp < now) return null;
    return p;
  } catch { return null; }
}
