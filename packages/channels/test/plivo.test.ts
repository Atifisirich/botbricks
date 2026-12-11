import { describe, expect, it } from "vitest";
import {
  HttpPlivoApi, PlivoPipelineProvider, buildStreamXml, callToken, callTokenValid, signedHeaders, verifySignedRequest,
  type AgentSnapshot, type ConversationResult, type PlaceCallRequest, type PlivoApi,
} from "../src";

const agent: AgentSnapshot = { agentId: "a", version: 1, name: "Asha", openingLine: "Hi", instructions: "x", languages: ["en"], fields: [], outcomes: [], maxDurationSec: 120, knowledge: [], voicemail: "hangup" };
const SECRET = "s3cret";
const result: ConversationResult = { providerRef: "c1", status: "completed", turns: [], extracted: {}, usage: { unit: "minute", rawSeconds: 30, connected: true, providerCostPaise: 120 }, startedAt: "2026-12-01T00:00:00Z", endedAt: "2026-12-01T00:00:30Z" };

function setup() {
  const placed: PlaceCallRequest[] = [], posts: { url: string; headers: Record<string, string>; body: string }[] = [];
  const api: PlivoApi = { placeCall: async (r) => { placed.push(r); return { requestUuid: "req-1" }; }, hangup: async () => undefined };
  const fetchImpl = (async (url: string, init: RequestInit) => { posts.push({ url, headers: init.headers as Record<string, string>, body: String(init.body) }); return new Response(null, { status: 204 }); }) as typeof fetch;
  const p = new PlivoPipelineProvider({ voiceServerUrl: "https://voice.example.com/", webhookSecret: SECRET, fromNumber: "+918000000000", fetchImpl, businessNameOf: () => "Sunrise" }, api);
  return { p, placed, posts };
}

describe("signing", () => {
  it("verifies, rejects tampering, wrong secrets and stale timestamps", () => {
    const h = signedHeaders(SECRET, "{}", "e1", new Date("2026-12-01T00:00:00Z"));
    const now = new Date("2026-12-01T00:00:10Z");
    expect(verifySignedRequest(SECRET, h, "{}", now)).toBe(true);
    expect(verifySignedRequest(SECRET, h, "{ }", now)).toBe(false);
    expect(verifySignedRequest("x", h, "{}", now)).toBe(false);
    expect(verifySignedRequest(SECRET, h, "{}", new Date("2026-12-01T01:00:00Z"))).toBe(false);
    expect(verifySignedRequest(SECRET, {}, "{}", now)).toBe(false);
  });
  it("per-call tokens bind to the conversation", () => {
    expect(callTokenValid(SECRET, "c1", callToken(SECRET, "c1"))).toBe(true);
    expect(callTokenValid(SECRET, "c2", callToken(SECRET, "c1"))).toBe(false);
  });
});

describe("answer XML", () => {
  it("builds Stream (and Record) and escapes the url", () => {
    const x = buildStreamXml({ wssUrl: "wss://v/ws?c=1&t=2", recordCallbackUrl: "https://v/rec?c=1&t=2" });
    expect(x).toContain('<Stream bidirectional="true" audioTrack="inbound" contentType="audio/x-l16;rate=16000" keepCallAlive="true">wss://v/ws?c=1&amp;t=2</Stream>');
    expect(x).toContain('<Record fileFormat="wav"');
    expect(buildStreamXml({ wssUrl: "wss://v/ws" })).not.toContain("<Record");
    expect(buildStreamXml({ wssUrl: "wss://v/ws" })).not.toContain("noiseCancellation");
    expect(buildStreamXml({ wssUrl: "wss://v/ws", noiseCancellation: 85 })).toContain('keepCallAlive="true" noiseCancellation="true" noiseCancellationLevel="85">');
    expect(buildStreamXml({ wssUrl: "wss://v/ws", noiseCancellation: 150 })).not.toContain("noiseCancellation");
  });
});

describe("PlivoPipelineProvider", () => {
  const req = { tenantId: "t", conversationId: "c1", to: "+919876543210", agent, vars: {} };
  it("registers the signed context with the voice server, then dials with a tokened answer_url", async () => {
    const { p, placed, posts } = setup();
    expect(await p.start(req)).toEqual({ providerRef: "c1" });
    expect(posts[0]!.url).toBe("https://voice.example.com/internal/calls");
    expect(verifySignedRequest(SECRET, posts[0]!.headers, posts[0]!.body)).toBe(true);
    expect(JSON.parse(posts[0]!.body)).toMatchObject({ conversationId: "c1", businessName: "Sunrise", fromNumber: "+918000000000" });
    expect(placed[0]).toMatchObject({ from: "+918000000000", to: "+919876543210", answerMethod: "POST" });
    expect(placed[0]!.answerUrl).toBe(`https://voice.example.com/plivo/answer?c=c1&t=${callToken(SECRET, "c1")}`);
  });
  it("requires E.164 numbers and never dials if registration fails", async () => {
    const { p, placed } = setup();
    await expect(p.start({ ...req, fromNumber: "08000000000" })).rejects.toThrow(/E\.164/);
    await expect(p.start({ ...req, to: "9876543210" })).rejects.toThrow(/E\.164/);
    expect(placed).toHaveLength(0);
    const failing = new PlivoPipelineProvider({ voiceServerUrl: "https://v", webhookSecret: SECRET, fromNumber: "+918000000000", fetchImpl: (async () => new Response("", { status: 500 })) as typeof fetch }, { placeCall: async (r) => { placed.push(r); return { requestUuid: "x" }; }, hangup: async () => undefined });
    await expect(failing.start(req)).rejects.toThrow(/Voice server/);
    expect(placed).toHaveLength(0);
  });
  it("verifies result webhooks and exposes the result idempotently", async () => {
    const { p } = setup();
    const body = JSON.stringify({ type: "call.ended", conversationId: "c1", result });
    const h = signedHeaders(SECRET, body);
    const ev = await p.handleWebhook(h, body);
    expect(ev).toMatchObject([{ providerEventId: "c1:end", providerRef: "c1", type: "call.ended" }]);
    expect((await p.handleWebhook(h, body))[0]!.providerEventId).toBe("c1:end");
    expect((await p.fetchResult("c1")).usage.providerCostPaise).toBe(120);
    await expect(p.handleWebhook({ ...h, "x-botbricks-signature": "sha256=00" }, body)).rejects.toThrow(/signature/);
    await expect(p.handleWebhook({}, body)).rejects.toThrow(/signature/);
  });
  it("attaches a late recording", async () => {
    const { p } = setup();
    const e1 = JSON.stringify({ type: "call.ended", conversationId: "c1", result }), e2 = JSON.stringify({ type: "call.recording", conversationId: "c1", recordingUrl: "https://r/1.wav" });
    await p.handleWebhook(signedHeaders(SECRET, e1), e1); await p.handleWebhook(signedHeaders(SECRET, e2), e2);
    expect((await p.fetchResult("c1")).recordingUrl).toBe("https://r/1.wav");
    expect(await p.getRecordingUrl("c1")).toBe("https://r/1.wav");
  });
});

describe("HttpPlivoApi", () => {
  const env = { authId: "AID", authToken: "TOK", apiBase: "https://api.plivo.com", fromNumber: "" };
  const fake = (status: number, body: string) => {
    const seen: { url: string; init: RequestInit }[] = [];
    const api = new HttpPlivoApi(env, (async (url: string, init: RequestInit) => { seen.push({ url, init }); return new Response(status === 204 ? null : body, { status }); }) as typeof fetch);
    return { api, seen };
  };
  it("dials with Basic auth, numbers without + and machine detection", async () => {
    const { api, seen } = fake(201, JSON.stringify({ request_uuid: "u1" }));
    expect(await api.placeCall({ from: "+918031278379", to: "+919876543210", answerUrl: "https://a", answerMethod: "POST", hangupUrl: "https://h", machineDetectionUrl: "https://m" })).toEqual({ requestUuid: "u1" });
    expect(seen[0]!.url).toBe("https://api.plivo.com/v1/Account/AID/Call/");
    expect(seen[0]!.init.headers).toMatchObject({ Authorization: `Basic ${Buffer.from("AID:TOK").toString("base64")}` });
    expect(JSON.parse(String(seen[0]!.init.body))).toEqual({ from: "918031278379", to: "919876543210", answer_url: "https://a", answer_method: "POST",
      hangup_url: "https://h", hangup_method: "POST", machine_detection: "true", machine_detection_url: "https://m", machine_detection_method: "POST" });
  });
  it("hangs up one call and never the whole account", async () => {
    const { api, seen } = fake(204, "");
    await api.hangup("");
    expect(seen).toHaveLength(0);
    await api.hangup("c-1");
    expect(seen[0]).toMatchObject({ url: "https://api.plivo.com/v1/Account/AID/Call/c-1/", init: { method: "DELETE" } });
  });
  it("maps failures to errors", async () => {
    const { api } = fake(402, "{}");
    await expect(api.placeCall({ from: "a", to: "b", answerUrl: "c", answerMethod: "POST" })).rejects.toMatchObject({ kind: "empty" });
  });
});
