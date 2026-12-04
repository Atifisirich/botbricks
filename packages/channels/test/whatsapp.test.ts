import { describe, it, expect } from "vitest";
import { createHmac } from "node:crypto";
import {
  MockWhatsAppAdapter, WhatsAppCloudAdapter, WhatsAppSendError, chatDisclosure, countVariables, isWhatsAppOptOut, mockInboundBody, mockStatusBody, parseWebhook,
  renderTemplate, sendWhatsAppTemplate, templatePayload, textPayload, toE164, verifyChallenge, verifySignature, whatsappEnvEnabled, whatsappPlatformEnv, type Queryable,
} from "../src";

const env = whatsappPlatformEnv({ WHATSAPP_APP_SECRET: "app-secret", WHATSAPP_VERIFY_TOKEN: "verify-me", WHATSAPP_ACCESS_TOKEN: "EAAG-platform-token-xxxxxxxx" });
const conn = { phoneNumberId: "1234567890", wabaId: "waba-1", accessToken: "EAAG-token" };
const sig = (body: string, secret = "app-secret") => "sha256=" + createHmac("sha256", secret).update(body).digest("hex");

/** fetch double that records calls and answers with a canned JSON response. */
function fakeFetch(status: number, json: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => { calls.push({ url: String(url), init }); return new Response(JSON.stringify(json), { status }); }) as unknown as typeof fetch;
  return { f, calls };
}

describe("webhook verification", () => {
  it("GET challenge only with mode=subscribe and the right token", () => {
    expect(verifyChallenge("verify-me", new URLSearchParams("hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345"))).toBe("12345");
    expect(verifyChallenge("verify-me", new URLSearchParams("hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345"))).toBeNull();
    expect(verifyChallenge("verify-me", new URLSearchParams("hub.mode=unsubscribe&hub.verify_token=verify-me&hub.challenge=1"))).toBeNull();
    expect(verifyChallenge("", new URLSearchParams("hub.mode=subscribe&hub.verify_token=&hub.challenge=1"))).toBeNull();
  });
  it("POST X-Hub-Signature-256 over the raw body, case-insensitive header", () => {
    const body = mockInboundBody({ phoneNumberId: "1234567890", from: "+919876543210", text: "hi" });
    expect(verifySignature("app-secret", { "X-Hub-Signature-256": sig(body) }, body)).toBe(true);
    expect(verifySignature("app-secret", { "x-hub-signature-256": sig(body) }, body)).toBe(true);
    expect(verifySignature("app-secret", { "x-hub-signature-256": sig(body, "other") }, body)).toBe(false);
    expect(verifySignature("app-secret", { "x-hub-signature-256": sig(body) }, body + " ")).toBe(false); // body tampered
    expect(verifySignature("app-secret", {}, body)).toBe(false);
    expect(verifySignature("", { "x-hub-signature-256": sig(body, "") }, body)).toBe(false); // never true without a secret
    expect(verifySignature("app-secret", { "x-hub-signature-256": "sha1=abc" }, body)).toBe(false);
  });
  it("cloud adapter refuses a bad signature", async () => {
    const a = new WhatsAppCloudAdapter(env);
    const body = mockInboundBody({ phoneNumberId: "1", from: "+919876543210", text: "hi" });
    expect(() => a.parse({ "x-hub-signature-256": "sha256=00" }, body)).toThrow(/signature/);
    expect(a.parse({ "x-hub-signature-256": sig(body) }, body)).toHaveLength(1);
    await expect(a.handleWebhook({}, body)).rejects.toThrow(/signature/);
  });
});

describe("webhook parsing", () => {
  it("normalises messages, contacts, statuses and non-text types", () => {
    const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "w", changes: [{ field: "messages", value: {
      metadata: { display_phone_number: "918000000000", phone_number_id: "PNID" },
      contacts: [{ profile: { name: "Riya" }, wa_id: "919876543210" }],
      messages: [
        { from: "919876543210", id: "wamid.A", timestamp: "1765000000", type: "text", text: { body: "Hello" } },
        { from: "919876543210", id: "wamid.B", timestamp: "1765000001", type: "interactive", interactive: { type: "button_reply", button_reply: { id: "y", title: "Yes" } } },
        { from: "919876543210", id: "wamid.C", timestamp: "1765000002", type: "image", image: { caption: "fee receipt" } },
        { from: "not-a-number", id: "wamid.D", type: "text", text: { body: "x" } },
      ],
      statuses: [{ id: "wamid.OUT", status: "failed", timestamp: "1765000003", recipient_id: "919876543210", errors: [{ code: 131047, title: "Re-engagement message" }] }],
    } }, { field: "account_update", value: {} }] }] });
    const ev = parseWebhook(raw);
    expect(ev.filter(e => e.kind === "message")).toHaveLength(3);
    expect(ev[0]).toMatchObject({ kind: "message", wamid: "wamid.A", phoneNumberId: "PNID", from: "+919876543210", profileName: "Riya", type: "text", text: "Hello" });
    expect(ev[0]!.kind === "message" && ev[0]!.at).toBe(new Date(1765000000 * 1000).toISOString());
    expect(ev[1]).toMatchObject({ text: "Yes", type: "interactive" });
    expect(ev[2]).toMatchObject({ text: "[image: fee receipt]" });
    expect(ev[3]).toMatchObject({ kind: "status", wamid: "wamid.OUT", status: "failed", recipient: "+919876543210", error: "131047 Re-engagement message" });
  });
  it("ignores other objects and empty bodies", () => {
    expect(parseWebhook(JSON.stringify({ object: "page", entry: [] }))).toEqual([]);
    expect(parseWebhook(JSON.stringify({ object: "whatsapp_business_account" }))).toEqual([]);
    expect(() => parseWebhook("not json")).toThrow();
  });
  it("status helper body round-trips", () => {
    const [s] = parseWebhook(mockStatusBody({ phoneNumberId: "P", to: "+919876543210", wamid: "wamid.X", status: "read" }));
    expect(s).toMatchObject({ kind: "status", status: "read", wamid: "wamid.X" });
    expect(toE164("91 98765-43210")).toBe("+919876543210"); expect(toE164("abc")).toBeNull();
  });
});

describe("send payloads (mocked fetch)", () => {
  it("text inside the service window", async () => {
    const { f, calls } = fakeFetch(200, { messaging_product: "whatsapp", messages: [{ id: "wamid.T1" }] });
    const r = await new WhatsAppCloudAdapter(env, f).sendText(conn, "+919876543210", "Hello there");
    expect(r.messageId).toBe("wamid.T1");
    expect(calls[0]!.url).toBe("https://graph.facebook.com/v21.0/1234567890/messages");
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer EAAG-token");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ messaging_product: "whatsapp", recipient_type: "individual", to: "919876543210", type: "text", text: { preview_url: false, body: "Hello there" } });
  });
  it("template with body variables", async () => {
    const { f, calls } = fakeFetch(200, { messages: [{ id: "wamid.T2" }] });
    await new WhatsAppCloudAdapter({ ...env, graphVersion: "v20.0" }, f).sendTemplate(conn, "+919876543210", "fee_reminder", "en", ["Riya", "Sloka", "₹5,000"]);
    expect(calls[0]!.url).toContain("/v20.0/1234567890/messages");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ messaging_product: "whatsapp", recipient_type: "individual", to: "919876543210", type: "template",
      template: { name: "fee_reminder", language: { code: "en" }, components: [{ type: "body", parameters: [{ type: "text", text: "Riya" }, { type: "text", text: "Sloka" }, { type: "text", text: "₹5,000" }] }] } });
    expect(templatePayload("+911", "hello_world", "en_US").template).toEqual({ name: "hello_world", language: { code: "en_US" } }); // no components without variables
    expect(textPayload("+919876543210", "x".repeat(5000)).text.body).toHaveLength(4096);
  });
  it("maps Graph errors; rate limits are retryable", async () => {
    const outside = fakeFetch(400, { error: { message: "Re-engagement message", code: 131047 } });
    const err = await new WhatsAppCloudAdapter(env, outside.f).sendText(conn, "+919876543210", "hi").catch(e => e);
    expect(err).toBeInstanceOf(WhatsAppSendError); expect(err.message).toMatch(/Re-engagement/); expect(err.retryable).toBe(false); expect(err.code).toBe(131047);
    const limited = fakeFetch(429, { error: { message: "Too many", code: 130429 } });
    expect(await new WhatsAppCloudAdapter(env, limited.f).sendText(conn, "+919876543210", "hi").catch(e => e.retryable)).toBe(true);
    await expect(new WhatsAppCloudAdapter(env, fakeFetch(200, {}).f).sendText({ ...conn, accessToken: "" }, "+919876543210", "hi")).rejects.toThrow(/access token/);
  });
  it("lists templates with paging and counts variables", async () => {
    let n = 0;
    const f = (async (url: string) => {
      n++;
      if (n === 1) return new Response(JSON.stringify({ data: [{ name: "fee_reminder", language: "en", status: "APPROVED", category: "UTILITY", components: [{ type: "HEADER", text: "Fees" }, { type: "BODY", text: "Hi {{1}}, {{2}} due" }] }], paging: { next: "https://graph.facebook.com/v21.0/next-page" } }), { status: 200 });
      expect(url).toBe("https://graph.facebook.com/v21.0/next-page");
      return new Response(JSON.stringify({ data: [{ name: "promo", language: "hi", status: "REJECTED", components: [] }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const list = await new WhatsAppCloudAdapter(env, f).listTemplates(conn);
    expect(list).toEqual([{ name: "fee_reminder", language: "en", status: "APPROVED", category: "UTILITY", body: "Hi {{1}}, {{2}} due", variableCount: 2 },
      { name: "promo", language: "hi", status: "REJECTED", category: undefined, body: "", variableCount: 0 }]);
    expect(countVariables("{{1}} {{3}} {{2}}")).toBe(3); expect(renderTemplate("Hi {{1}}, {{2}}", ["A"])).toBe("Hi A, {{2}}");
  });
});

describe("mock adapter", () => {
  it("records sends in an outbox and verifies its own signatures", async () => {
    const m = new MockWhatsAppAdapter();
    const r = await m.sendTemplate({ phoneNumberId: "P", accessToken: "" }, "+919876543210", "fee_reminder", "en", ["Riya", "Sloka", "₹5,000"]);
    expect(r.messageId).toMatch(/^wamid\.mock\./);
    expect(m.outbox[0]).toMatchObject({ to: "+919876543210", type: "template", body: expect.stringContaining("Riya") });
    const body = mockInboundBody({ phoneNumberId: "P", from: "+919876543210", text: "hi" });
    expect(m.parse(m.sign(body), body)).toHaveLength(1);
    expect(() => m.parse({}, body)).toThrow(/signature/);
    m.failFor.add("+919000000000");
    await expect(m.sendText({ phoneNumberId: "P", accessToken: "" }, "+919000000000", "x")).rejects.toThrow();
    expect((await m.listTemplates()).find(t => t.name === "fee_reminder")?.variableCount).toBe(3);
  });
});

describe("opt-out and disclosure", () => {
  it.each(["STOP", "stop", " Stop. ", "UNSUBSCRIBE", "opt out", "Please unsubscribe me", "stop messaging me", "don't message me", "do not call me again", "band karo", "बंद करो"])("opt-out: %s", t => {
    expect(isWhatsAppOptOut(t)).toBe(true);
  });
  it.each(["Can you stop by tomorrow?", "yes", "When does school stop for holidays", "", "Is the bus stop near?"])("not opt-out: %s", t => {
    expect(isWhatsAppOptOut(t)).toBe(false);
  });
  it("adds the AI disclosure only when missing", () => {
    expect(chatDisclosure("How can I help?", "Sloka School")).toBe("Hi, this is an automated assistant for Sloka School. How can I help?");
    expect(chatDisclosure("Hello, I am an automated AI assistant from Sloka.", "Sloka")).toBe("Hello, I am an automated AI assistant from Sloka.");
  });
  it("env flag", () => {
    expect(whatsappEnvEnabled({ WHATSAPP_ENABLED: "on" })).toBe(true); expect(whatsappEnvEnabled({ WHATSAPP_ENABLED: "off" })).toBe(false); expect(whatsappEnvEnabled({})).toBe(false);
  });
});

describe("sendWhatsAppTemplate (tenant rules, fake db)", () => {
  const db = (o: { channel?: boolean; dnc?: boolean; status?: string; vars?: number } = {}): Queryable => ({
    async query(sql: string) {
      if (/from channels/.test(sql)) return { rows: o.channel === false ? [] : [{ id: "ch1", tenant_id: "t1", provider: "whatsapp_mock", config: { phone_number_id: "P", waba_id: "W", display_number: "+918000000000", agent_id: "a1" } }] };
      if (/from dnc_entries/.test(sql)) return { rows: o.dnc ? [{ "?column?": 1 }] : [] };
      if (/from whatsapp_templates/.test(sql)) return { rows: o.status === "missing" ? [] : [{ status: o.status ?? "APPROVED", body: "Hi {{1}} from {{2}}", variable_count: o.vars ?? 2 }] };
      return { rows: [] };
    },
  });
  const input = { tenantId: "t1", to: "+919876543210", templateName: "fee_reminder", language: "en", variables: ["Riya", "Sloka"] };
  it("sends and renders the body", async () => {
    const m = new MockWhatsAppAdapter();
    const r = await sendWhatsAppTemplate(db(), input, { adapter: m });
    expect(r).toMatchObject({ channelId: "ch1", to: "+919876543210", body: "Hi Riya from Sloka" });
    expect(m.outbox).toHaveLength(1);
  });
  it("enforces the rules before anything is sent", async () => {
    const m = new MockWhatsAppAdapter();
    await expect(sendWhatsAppTemplate(db({ channel: false }), input, { adapter: m })).rejects.toMatchObject({ code: "no_channel" });
    await expect(sendWhatsAppTemplate(db(), { ...input, to: "98765" }, { adapter: m })).rejects.toMatchObject({ code: "bad_number" });
    await expect(sendWhatsAppTemplate(db({ dnc: true }), input, { adapter: m })).rejects.toMatchObject({ code: "dnc" });
    await expect(sendWhatsAppTemplate(db({ status: "missing" }), input, { adapter: m })).rejects.toMatchObject({ code: "no_template" });
    await expect(sendWhatsAppTemplate(db({ status: "PENDING" }), input, { adapter: m })).rejects.toMatchObject({ code: "template_not_approved" });
    await expect(sendWhatsAppTemplate(db({ vars: 3 }), input, { adapter: m })).rejects.toMatchObject({ code: "variables" });
    expect(m.outbox).toHaveLength(0);
  });
});
