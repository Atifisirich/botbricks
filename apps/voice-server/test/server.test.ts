import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { callToken, signedHeaders, verifySignedRequest, type VoiceResultEnvelope } from "@botbricks/channels";
import { createVoiceServer } from "../src/server";
import { PcmReader } from "../src/wire";
import { ctx, fakes } from "./helpers";
import { speechFrame, silenceFrame, wire } from "./helpers";

const SECRET = "test-secret";
interface Hook { headers: Record<string, string>; body: string; env: VoiceResultEnvelope }
let srv: ReturnType<typeof createVoiceServer>, port: number, hooks: Hook[], hookStatus: number[];
const url = (p: string) => `http://127.0.0.1:${port}${p}`;
const qs = (id = "conv1", t = callToken(SECRET, id)) => `?c=${id}&t=${t}`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (fn: () => boolean, ms = 3000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error("timeout"); await wait(10); } };

async function register(over = {}) {
  const body = JSON.stringify({ ...ctx(), ...over });
  return fetch(url("/internal/calls"), { method: "POST", headers: signedHeaders(SECRET, body), body });
}

beforeEach(async () => {
  hooks = []; hookStatus = [];
  const f = fakes({ replies: ["Thanks, bye. [END]"], extraction: JSON.stringify({ fields: { will_pay: true }, outcome: "promised", evidence: "I will pay" }) });
  srv = createVoiceServer({
    secret: SECRET, publicUrl: "https://voice.example.com", resultWebhookUrl: "https://app.example.com/hook", providersFor: () => f.providers,
    sleep: async () => undefined, webhookBaseDelayMs: 1,
    fetchImpl: (async (_u: string, init: RequestInit) => {
      const h = Object.fromEntries(Object.entries(init.headers as Record<string, string>));
      const body = String(init.body); hooks.push({ headers: h, body, env: JSON.parse(body) });
      return new Response("", { status: hookStatus.shift() ?? 200 });
    }) as typeof fetch,
  });
  port = await srv.listen(0);
});
afterEach(async () => { await srv.close(); });

describe("auth", () => {
  it("makes a signed voice sample as a WAV, narrowed for a phone when asked", async () => {
    const send = (extra: object, secret = SECRET) => { const body = JSON.stringify({ text: "Hello", language: "hi", speaker: "multi:ishita", ...extra }); return fetch(url("/internal/preview"), { method: "POST", headers: signedHeaders(secret, body), body }); };
    expect((await send({}, "wrong")).status).toBe(401);
    expect((await send({ text: "x".repeat(301) })).status).toBe(400);
    const rate = async (r: Response) => Buffer.from(await r.arrayBuffer()).readUInt32LE(24);
    expect(await rate(await send({}))).toBe(24000);
    expect(await rate(await send({ phone: true }))).toBe(8000);
  });

  it("rejects internal registration with a bad signature, accepts a good one", async () => {
    const body = JSON.stringify(ctx());
    expect((await fetch(url("/internal/calls"), { method: "POST", headers: { ...signedHeaders("wrong", body) }, body })).status).toBe(401);
    expect((await fetch(url("/internal/calls"), { method: "POST", body })).status).toBe(401);
    expect((await register()).status).toBe(204);
    expect((await register({ agent: { nope: 1 } })).status).toBe(400);
  });
  it("rejects bad or missing tokens on answer/events/recording", async () => {
    await register();
    for (const p of ["/plivo/answer", "/plivo/events", "/plivo/recording"]) {
      expect((await fetch(url(p), { method: "POST" })).status).toBe(401);
      expect((await fetch(url(p + qs("conv1", "bad")), { method: "POST" })).status).toBe(401);
      // a valid token for another call is not valid here
      expect((await fetch(url(p + qs("conv1", callToken(SECRET, "other"))), { method: "POST" })).status).toBe(401);
    }
    expect((await fetch(url("/plivo/answer" + qs("unknown")), { method: "POST" })).status).toBe(404);
  });
  it("refuses WebSocket upgrades without a valid token", async () => {
    await register();
    for (const q of ["", "?c=conv1", "?c=conv1&t=bad"]) {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws${q}`);
      await new Promise<void>((res) => { ws.on("error", () => res()); ws.on("open", () => res()); });
      expect(ws.readyState).not.toBe(WebSocket.OPEN); ws.terminate();
    }
  });
});

describe("answer", () => {
  it("returns Stream XML with a signed wss url, and the same XML when asked again", async () => {
    await register();
    const a = await (await fetch(url("/plivo/answer" + qs()), { method: "POST", body: "CallUUID=abc" })).text();
    expect(a).toContain("<Response>");
    expect(a).toMatch(/<Stream [^>]*bidirectional="true"[^>]*contentType="audio\/x-l16;rate=16000"[^>]*>wss:\/\/voice\.example\.com\/ws\?c=conv1&amp;t=[\w-]+<\/Stream>/);
    expect(a).toContain("/plivo/recording?c=conv1&amp;t=");
    const b = await (await fetch(url("/plivo/answer" + qs()), { method: "POST" })).text();
    expect(b).toBe(a);
  });
});

async function connect(id = "conv1") {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws${qs(id)}`);
  const sent: { event: string; media?: { payload: string; contentType: string } }[] = [];
  ws.on("message", (d) => sent.push(JSON.parse(d.toString())));
  await new Promise<void>((r) => ws.on("open", () => r()));
  ws.send(JSON.stringify({ event: "start", start: { streamId: "s1", callId: "call-1" } }));
  return { ws, sent };
}

describe("stream", () => {
  it("runs a call end to end and posts a signed result exactly once", async () => {
    await register();
    const { ws, sent } = await connect();
    await until(() => sent.some((m) => m.event === "playAudio"));
    expect(Buffer.from(sent.find((m) => m.event === "playAudio")!.media!.payload, "base64")).toHaveLength(640);
    // wait for the opening to finish, then the caller speaks
    await wait(300);
    for (let i = 0; i < 20; i++) ws.send(JSON.stringify({ event: "media", media: { payload: wire(speechFrame()) } }));
    for (let i = 0; i < 40; i++) ws.send(JSON.stringify({ event: "media", media: { payload: wire(silenceFrame()) } }));
    await until(() => hooks.length === 1);
    const h = hooks[0]!;
    expect(h.env).toMatchObject({ type: "call.ended", conversationId: "conv1", doNotContact: false });
    expect(h.env.result).toMatchObject({ status: "completed", outcome: "promised", extracted: { will_pay: true } });
    expect(h.env.result!.turns.map((t) => t.role)).toEqual(["agent", "user", "agent"]);
    expect(verifySignedRequest(SECRET, h.headers, h.body)).toBe(true);
    expect(verifySignedRequest("other", h.headers, h.body)).toBe(false);
    expect(h.headers["x-botbricks-event-id"]).toBe("conv1:end");
    await until(() => ws.readyState === WebSocket.CLOSED); // closing the stream ends the call
    await wait(100); expect(hooks).toHaveLength(1);
    ws.terminate();
  });

  it("finishes the call if the stream drops", async () => {
    await register();
    const { ws, sent } = await connect();
    await until(() => sent.length > 0);
    ws.send(JSON.stringify({ event: "stop" }));
    await until(() => hooks.length === 1);
    expect(hooks[0]!.env.result!.status).toBe("completed");
  });

  it("retries the result webhook with backoff on server errors", async () => {
    hookStatus.push(500, 503);
    await register();
    const { ws, sent } = await connect();
    await until(() => sent.length > 0);
    ws.send(JSON.stringify({ event: "stop" }));
    await until(() => hooks.length === 3);
    expect(new Set(hooks.map((h) => h.body)).size).toBe(1);
    ws.terminate();
  });
});

describe("callbacks are idempotent", () => {
  it("delivers a no-answer result once however often Plivo repeats the event", async () => {
    await register();
    const post = () => fetch(url("/plivo/events" + qs()), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "CallUUID=call-9&CallStatus=no-answer" });
    expect((await post()).status).toBe(200);
    expect(await (await post()).text()).toBe("duplicate");
    await until(() => hooks.length === 1); await wait(50);
    expect(hooks).toHaveLength(1);
    expect(hooks[0]!.env.result).toMatchObject({ status: "no_answer", usage: { connected: false, providerCostPaise: 0 } });
    // a different event after finalisation does not produce a second result
    await fetch(url("/plivo/events" + qs()), { method: "POST", body: JSON.stringify({ CallUUID: "call-9", CallStatus: "busy" }), headers: { "content-type": "application/json" } });
    await wait(50); expect(hooks).toHaveLength(1);
  });

  it("stores a recording once and forwards a late one as an update", async () => {
    await register();
    const rec = (u: string) => fetch(url("/plivo/recording" + qs()), { method: "POST", body: JSON.stringify({ RecordUrl: u }), headers: { "content-type": "application/json" } });
    expect((await rec("https://rec.example/1.wav")).status).toBe(200);
    expect(await (await rec("https://rec.example/1.wav")).text()).toBe("duplicate");
    const { ws, sent } = await connect();
    await until(() => sent.length > 0);
    ws.send(JSON.stringify({ event: "stop" }));
    await until(() => hooks.length === 1);
    expect(hooks[0]!.env.result!.recordingUrl).toBe("https://rec.example/1.wav");
    await rec("https://rec.example/2.wav");
    await until(() => hooks.length === 2);
    expect(hooks[1]!.env).toMatchObject({ type: "call.recording", recordingUrl: "https://rec.example/2.wav" });
    ws.terminate();
  });

  it("reads why an unanswered call did not connect from the hangup cause", async () => {
    await register();
    await fetch(url("/plivo/events" + qs()), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "CallUUID=call-8&CallStatus=completed&HangupCauseName=No+Answer" });
    await until(() => hooks.length === 1);
    expect(hooks[0]!.env.result!.status).toBe("no_answer");
  });

  it("applies the voicemail policy when Plivo reports a machine", async () => {
    await register();
    const { ws, sent } = await connect();
    await until(() => sent.length > 0);
    await fetch(url("/plivo/events" + qs()), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "CallUUID=call-1&Machine=true&CallStatus=in-progress" });
    await until(() => hooks.length === 1);
    expect(hooks[0]!.env.result!.status).toBe("voicemail");
    ws.terminate();
  });
});

describe("audio byte order", () => {
  const samples = Int16Array.from({ length: 320 }, (_, i) => (i % 7) - 3); // quiet audio
  const le = Buffer.from(samples.buffer.slice(0));
  const be = Buffer.from(le).swap16();
  it.each([["little-endian", le], ["big-endian", be]])("reads %s audio, ignoring leading digital silence", (_n, bytes) => {
    const r = new PcmReader();
    for (let i = 0; i < 40; i++) r.read(new Uint8Array(640));
    for (let i = 0; i < 30; i++) r.read(bytes);
    expect(Array.from(r.read(bytes))).toEqual(Array.from(samples));
  });
});

describe("a practice talk in the browser", () => {
  const open = (path: string, id: string) => new Promise<{ ws: WebSocket; status?: number }>((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}${qs(id)}`);
    ws.on("open", () => resolve({ ws }));
    ws.on("unexpected-response", (_q, r) => resolve({ ws, status: r.statusCode }));
    ws.on("error", () => undefined);
  });
  it("opens only on its own path, and a phone call never on that one", async () => {
    await register({ conversationId: "talk1", browser: true });
    await register({ conversationId: "phone1" });
    expect((await open("/ws", "talk1")).status).toBe(401);
    expect((await open("/browser", "phone1")).status).toBe(401);
    const bad = await new Promise<number | undefined>((r) => { const w = new WebSocket(`ws://127.0.0.1:${port}/browser${qs("talk1", "bad")}`); w.on("unexpected-response", (_q, x) => r(x.statusCode)); w.on("error", () => undefined); });
    expect(bad).toBe(401);
  });
  it("speaks to the browser, hears it, shows the words, and reports nothing back", async () => {
    await register({ conversationId: "talk2", browser: true });
    const { ws } = await open("/browser", "talk2");
    let audio = 0; const texts: string[] = [];
    ws.on("message", (m, binary) => { if (binary) audio += (m as Buffer).length; else texts.push(m.toString()); });
    await until(() => audio > 0, 5000); // the opening line
    await wait(300); // let it finish, then the person speaks
    const bytes = (p: Int16Array) => Buffer.from(p.buffer, p.byteOffset, p.byteLength);
    for (let i = 0; i < 25; i++) ws.send(bytes(speechFrame()));
    for (let i = 0; i < 60; i++) ws.send(bytes(silenceFrame()));
    await until(() => texts.some((t) => t.includes("I will pay on Monday")), 8000);
    ws.send(JSON.stringify({ type: "stop" }));
    await wait(300);
    expect(hooks.filter((h) => h.env.conversationId === "talk2")).toHaveLength(0);
    ws.close();
  }, 20_000);
});
