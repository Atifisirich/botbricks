import { describe, it, expect } from "vitest";
import { SarvamAgentsProvider, CallServiceError, agentVariables, webhookToken, webhookTokenValid, type AgentSnapshot } from "../src";
const agent: AgentSnapshot = { agentId: "a1", version: 2, name: "Asha", openingLine: "Hello {{student_name}}'s parent, I am an automated assistant.", instructions: "Remind about fee {{fee_due}}.", languages: ["hi", "en"],
  fields: [{ key: "promise_date", label: "Promise date", type: "date" }], outcomes: ["Promised", "Paid"], maxDurationSec: 300, knowledge: ["Fee due date is 10th."], voicemail: "hangup" };
const env = (fetchImpl: typeof fetch) => ({ apiKey: "k", orgId: "o", workspaceId: "w", appId: "app", appVersion: 3, connectionId: "c", agentNumber: "+914000000000", appUrl: "https://app.example.com/", webhookSecret: "s3cret", fetchImpl });
const req = { tenantId: "t1", conversationId: "c1", to: "+919876543210", agent, vars: { student_name: "Riya", fee_due: "₹12,000" } };
describe("sarvam agents adapter", () => {
  it("fills variables and posts a signed webhook url", async () => {
    let body: any, hdr: any;
    const p = new SarvamAgentsProvider(env((async (_u: any, i: any) => { body = JSON.parse(i.body); hdr = i.headers; return new Response(JSON.stringify({ attempt_id: "att1" }), { status: 200 }); }) as any), () => "Sloka School");
    const r = await p.start(req);
    expect(r.providerRef).toBe("att1"); expect(hdr["X-API-Key"]).toBe("k");
    expect(body.app_config.agent_variables).toMatchObject({ business_name: "Sloka School", language: "Hindi", max_minutes: "5" });
    expect(body.app_config.agent_variables.opening_line).toContain("Riya"); expect(body.app_config.agent_variables.instructions).toContain("₹12,000");
    expect(body.user_config.user_phone_number).toBe("+919876543210");
    const url = new URL(body.webhook_config.url); expect(url.origin).toBe("https://app.example.com");
    expect(webhookTokenValid("s3cret", "c1", url.searchParams.get("t")!)).toBe(true);
    expect(webhookTokenValid("s3cret", "c2", url.searchParams.get("t")!)).toBe(false);
  });
  it("maps Sarvam failures", async () => {
    const mk = (status: number) => new SarvamAgentsProvider(env((async () => new Response(JSON.stringify({ detail: [{ msg: "bad number" }] }), { status })) as any));
    await expect(mk(422).start(req)).rejects.toThrow(/bad number/);
    await expect(mk(422).start(req)).rejects.not.toBeInstanceOf(CallServiceError);
    await expect(mk(429).start(req)).rejects.toMatchObject({ kind: "busy" });
    await expect(mk(402).start(req)).rejects.toMatchObject({ kind: "empty" });
  });
  it("normalises the end-of-call webhook", async () => {
    const p = new SarvamAgentsProvider(env(fetch));
    const ev = await p.handleWebhook({}, JSON.stringify({ attempt_id: "att1", status: "connected", duration: 95, interaction_transcript: [{ role: "agent", en_text: "Hi" }, { role: "user", en_text: "Yes" }] }));
    expect(ev[0]!.providerEventId).toBe("att1:end");
    const r = await p.fetchResult("att1");
    expect(r).toMatchObject({ status: "completed", usage: { rawSeconds: 95, connected: true } }); expect(r.turns).toHaveLength(2);
    await p.handleWebhook({}, JSON.stringify({ attempt_id: "att2", status: "no_answer" }));
    expect((await p.fetchResult("att2")).usage.connected).toBe(false);
  });
});
