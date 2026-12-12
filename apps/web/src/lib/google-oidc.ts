import { createPublicKey, verify, type JsonWebKey } from "node:crypto";

/**
 * Lets Google Cloud Scheduler call the dialler's tick every minute without a shared password: Scheduler sends a token signed
 * by Google for one service account, and this checks Google's signature, who it is for, who sent it and that it is fresh.
 */
const CERTS = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);
/** The service account the tick timer runs as (TICK_SERVICE_ACCOUNT to change). */
export const TICK_ACCOUNT = () => process.env.TICK_SERVICE_ACCOUNT || "botbricks-tick@botbricks.iam.gserviceaccount.com";

let keys: { at: number; byKid: Map<string, JsonWebKey> } | null = null;
async function googleKey(kid: string): Promise<JsonWebKey | undefined> {
  if (!keys || Date.now() - keys.at > 3_600_000 || !keys.byKid.has(kid)) {
    const r = await fetch(CERTS, { cache: "no-store" });
    if (!r.ok) throw new Error(`Google certs ${r.status}`);
    const body = await r.json() as { keys: (JsonWebKey & { kid: string })[] };
    keys = { at: Date.now(), byKid: new Map(body.keys.map(k => [k.kid, k])) };
  }
  return keys.byKid.get(kid);
}
const part = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString("utf8"));

/** True when the request carries a valid Google token for `audience`, sent by `account`. */
export async function googleSignedBy(req: Request, audience: string, account = TICK_ACCOUNT()): Promise<boolean> {
  try {
    const auth = req.headers.get("authorization") ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    const [h, p, sig] = token.split(".");
    if (!h || !p || !sig) return false;
    const header = part(h) as { alg?: string; kid?: string }, claims = part(p) as { iss?: string; aud?: string; exp?: number; email?: string; email_verified?: boolean };
    if (header.alg !== "RS256" || !header.kid) return false;
    const jwk = await googleKey(header.kid);
    if (!jwk) return false;
    const ok = verify("RSA-SHA256", Buffer.from(`${h}.${p}`), createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(sig, "base64url"));
    const now = Math.floor(Date.now() / 1000);
    return ok && ISSUERS.has(claims.iss ?? "") && claims.aud === audience && (claims.exp ?? 0) > now
      && claims.email === account && claims.email_verified === true;
  } catch {
    return false;
  }
}
