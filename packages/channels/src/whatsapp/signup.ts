/**
 * Meta Embedded Signup (v4, Tech Provider): the server-side half of the "Connect WhatsApp" button.
 *
 * The browser popup returns a short-lived code (5 minutes) plus the client's WhatsApp account id and phone number id.
 * Here the code becomes the client's own "business token", then we check the number really belongs to what the token can
 * see, subscribe our app to that account's webhooks and register the number for the Cloud API.
 * The client pays Meta for messages with their own payment method (we are not a Solution Partner).
 *
 * Docs: developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider
 */
import { createHmac } from "node:crypto";
import { WhatsAppSendError, whatsappPlatformEnv, type WaConnection, type WhatsAppPlatformEnv } from "./cloud";

export interface SignupConfig { appId: string; configId: string; appSecret: string; graphVersion: string }

/** Null (button hidden) until the app id, the Facebook Login for Business configuration id and the app secret are all set. */
export function whatsappSignupConfig(e: Record<string, string | undefined> = process.env): SignupConfig | null {
  const appId = (e.META_APP_ID || "").trim(), configId = (e.META_WA_SIGNUP_CONFIG_ID || "").trim();
  const env = whatsappPlatformEnv(e);
  return appId && configId && env.appSecret ? { appId, configId, appSecret: env.appSecret, graphVersion: env.graphVersion } : null;
}

/**
 * Two-step verification PIN set when the number is registered. Derived (not stored) so connecting the same number again
 * sends the same PIN. The client can change it in WhatsApp Manager.
 */
export function signupPin(appSecret: string, phoneNumberId: string): string {
  const n = createHmac("sha256", appSecret).update(`wa-pin:${phoneNumberId}`).digest().readUInt32BE(0);
  return String(n % 1_000_000).padStart(6, "0");
}

type GraphError = { error?: { message?: string; code?: number } };
/** One Graph call. Error messages carry Meta's text only, never the URL (it can hold the app secret and the code). */
async function graph<T>(fetchImpl: typeof fetch, url: string, init: RequestInit, what: string): Promise<T> {
  const res = await fetchImpl(url, init).catch(() => { throw new WhatsAppSendError(`Could not reach Meta while ${what}. Please try again.`, 0, undefined, true); });
  const data = (await res.json().catch(() => ({}))) as T & GraphError;
  if (!res.ok || data.error) throw new WhatsAppSendError(`Meta refused while ${what}${data.error?.message ? `: ${data.error.message}` : "."}`, res.status, data.error?.code);
  return data;
}
const url = (env: WhatsAppPlatformEnv, path: string) => `${env.graphBase}/${env.graphVersion}/${path}`;
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/** Turn the popup's code into the client's business token. Server only: uses the app secret. */
export async function exchangeSignupCode(code: string, cfg: SignupConfig, env: WhatsAppPlatformEnv = whatsappPlatformEnv(), fetchImpl: typeof fetch = fetch): Promise<string> {
  const q = new URLSearchParams({ client_id: cfg.appId, client_secret: cfg.appSecret, code });
  const d = await graph<{ access_token?: string }>(fetchImpl, `${url(env, "oauth/access_token")}?${q}`, {}, "confirming your sign-in");
  if (!d.access_token) throw new WhatsAppSendError("Meta did not return an access token. Please connect again.", 0);
  return d.access_token;
}

/** The phone number as Meta knows it, only if it is on this WhatsApp account (stops made-up ids sent by a browser). */
export async function fetchSignupNumber(conn: WaConnection, env: WhatsAppPlatformEnv = whatsappPlatformEnv(), fetchImpl: typeof fetch = fetch): Promise<{ displayNumber: string; verifiedName: string }> {
  const d = await graph<{ data?: { id?: string; display_phone_number?: string; verified_name?: string }[] }>(fetchImpl,
    url(env, `${encodeURIComponent(conn.wabaId ?? "")}/phone_numbers?fields=id,display_phone_number,verified_name&limit=100`), { headers: bearer(conn.accessToken) }, "reading your phone number");
  const n = (d.data ?? []).find(x => x.id === conn.phoneNumberId);
  const displayNumber = "+" + String(n?.display_phone_number ?? "").replace(/\D/g, "");
  if (!n || !/^\+[1-9]\d{6,14}$/.test(displayNumber)) throw new WhatsAppSendError("That phone number was not found on your WhatsApp account. Please connect again.", 0);
  return { displayNumber, verifiedName: n.verified_name ?? "" };
}

/** Subscribe our app to the account's webhooks, then register the number for the Cloud API. */
export async function activateSignupNumber(conn: WaConnection, pin: string, env: WhatsAppPlatformEnv = whatsappPlatformEnv(), fetchImpl: typeof fetch = fetch): Promise<void> {
  await graph(fetchImpl, url(env, `${encodeURIComponent(conn.wabaId ?? "")}/subscribed_apps`), { method: "POST", headers: bearer(conn.accessToken) }, "switching on incoming messages");
  try {
    await graph(fetchImpl, url(env, `${encodeURIComponent(conn.phoneNumberId)}/register`),
      { method: "POST", headers: { ...bearer(conn.accessToken), "content-type": "application/json" }, body: JSON.stringify({ messaging_product: "whatsapp", pin }) }, "registering your number");
  } catch (e) {
    // 133005 = the number already has a two-step verification PIN that is not ours.
    if (e instanceof WhatsAppSendError && e.code === 133005) throw new WhatsAppSendError("This number already has a two-step verification PIN. Turn it off in WhatsApp Manager (phone number settings), then connect again.", e.status, e.code);
    throw e;
  }
}
