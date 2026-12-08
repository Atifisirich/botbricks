import { describe, it, expect } from "vitest";
import { activateSignupNumber, exchangeSignupCode, fetchSignupNumber, signupPin, whatsappPlatformEnv, whatsappSignupConfig } from "../src/index";

const vars = { META_APP_ID: "111", META_WA_SIGNUP_CONFIG_ID: "222", WHATSAPP_APP_SECRET: "app-secret" };
const env = whatsappPlatformEnv(vars);
const cfg = whatsappSignupConfig(vars)!;
const conn = { phoneNumberId: "555001", wabaId: "999001", accessToken: "business-token-xxxxxxxxxxxx" };

function stub(...replies: [number, unknown][]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const [status, body] = replies[calls.length - 1]!;
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("embedded signup", () => {
  it("is off until app id, configuration id and app secret are all set", () => {
    expect(cfg).toMatchObject({ appId: "111", configId: "222" });
    for (const k of Object.keys(vars)) expect(whatsappSignupConfig({ ...vars, [k]: "" })).toBeNull();
  });
  it("derives a stable six-digit PIN per number", () => {
    expect(signupPin("s", "1")).toMatch(/^\d{6}$/);
    expect(signupPin("s", "1")).toBe(signupPin("s", "1"));
    expect(signupPin("s", "1")).not.toBe(signupPin("s", "2"));
  });
  it("exchanges the code for the business token", async () => {
    const { f, calls } = stub([200, { access_token: "tok" }]);
    await expect(exchangeSignupCode("the code", cfg, env, f)).resolves.toBe("tok");
    const u = new URL(calls[0]!.url);
    expect(u.pathname).toMatch(/\/oauth\/access_token$/);
    expect(Object.fromEntries(u.searchParams)).toEqual({ client_id: "111", client_secret: "app-secret", code: "the code" });
  });
  it("never puts the app secret or code in an error", async () => {
    for (const f of [stub([400, { error: { message: "This authorization code has expired." } }]).f, (async () => { throw new Error("boom https://x?client_secret=app-secret"); }) as unknown as typeof fetch]) {
      const e = await exchangeSignupCode("the-code", cfg, env, f).catch(x => x as Error);
      expect((e as Error).name).toBe("WhatsAppSendError");
      expect((e as Error).message).not.toMatch(/app-secret|the-code/);
    }
  });
  it("accepts only a number that is on the account", async () => {
    const list = { data: [{ id: "555001", display_phone_number: "+91 90000-00001", verified_name: "Sloka" }] };
    await expect(fetchSignupNumber(conn, env, stub([200, list]).f)).resolves.toEqual({ displayNumber: "+919000000001", verifiedName: "Sloka" });
    await expect(fetchSignupNumber({ ...conn, phoneNumberId: "555002" }, env, stub([200, list]).f)).rejects.toThrow(/not found/);
  });
  it("subscribes to webhooks, then registers the number", async () => {
    const { f, calls } = stub([200, { success: true }], [200, { success: true }]);
    await activateSignupNumber(conn, "123456", env, f);
    expect(calls.map(c => [c.init.method, new URL(c.url).pathname.split("/").slice(2).join("/")])).toEqual([["POST", "999001/subscribed_apps"], ["POST", "555001/register"]]);
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ messaging_product: "whatsapp", pin: "123456" });
  });
  it("explains a PIN that is already set", async () => {
    const { f } = stub([200, { success: true }], [400, { error: { message: "PIN mismatch", code: 133005 } }]);
    await expect(activateSignupNumber(conn, "123456", env, f)).rejects.toThrow(/two-step verification PIN/);
  });
});
