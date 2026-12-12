import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer, type WebSocket as ServerSocket } from "ws";
import type { AddressInfo } from "node:net";
import { KrispVoiceIsolation } from "../src/krisp";

let server: WebSocketServer | undefined;
afterEach(async () => { await new Promise<void>((r) => (server ? server.close(() => r()) : r())); server = undefined; });

/** A stand-in for Krisp: answers the hello with "ready" (or an error), then sends every frame back halved, as "cleaned" audio. */
async function fakeKrisp(mode: "echo" | "refuse" | "silent" = "echo") {
  const seen = { hello: null as unknown, frameSizes: [] as number[], auth: "" };
  server = new WebSocketServer({ port: 0 });
  server.on("connection", (ws: ServerSocket, req) => {
    seen.auth = new URL(req.url ?? "/", "http://x").searchParams.get("authorization") ?? "";
    ws.on("message", (data, isBinary) => {
      if (!isBinary) {
        seen.hello = JSON.parse(String(data));
        ws.send(JSON.stringify(mode === "refuse" ? { type: "error", code: "concurrency_limit_exceeded", message: "full" } : { type: "ready" }));
        return;
      }
      const buf = data as Buffer;
      seen.frameSizes.push(buf.length);
      if (mode !== "echo") return;
      const pcm = new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
      ws.send(Buffer.from(pcm.map((v) => v >> 1).buffer));
    });
  });
  await new Promise((r) => server!.once("listening", r));
  return { url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
}
const frame20ms = (v: number) => new Int16Array(320).fill(v);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Krisp voice isolation", () => {
  it("sends 30 ms frames after the hello and hands on the cleaned audio", async () => {
    const { url, seen } = await fakeKrisp();
    const heard: number[] = [];
    const c = new KrispVoiceIsolation({ apiKey: "k", url }).open((pcm) => heard.push(...pcm));
    await wait(200);
    expect(c.active).toBe(true);
    for (let i = 0; i < 3; i++) c.push(frame20ms(1000)); // 60 ms in
    await wait(200);
    expect(seen.auth).toBe("Api-Key k");
    expect(seen.hello).toMatchObject({ model: "VIVA-tel", sample_rate: 16000 });
    expect(seen.frameSizes).toEqual([960, 960]);
    expect(heard).toHaveLength(960);
    expect(heard.every((v) => v === 500)).toBe(true); // the cleaned copy, never the original
    expect(c.seconds).toBeCloseTo(0.06);
    c.close();
  });
  it("passes the caller's own audio on before Krisp is ready", async () => {
    const { url } = await fakeKrisp();
    const heard: number[] = [];
    const c = new KrispVoiceIsolation({ apiKey: "k", url }).open((pcm) => heard.push(...pcm));
    c.push(frame20ms(7)); // straight away, before "ready"
    expect(heard).toHaveLength(320);
    c.close();
  });
  it("falls back to the caller's own audio when every slot is taken", async () => {
    const { url } = await fakeKrisp("refuse");
    const heard: number[] = [];
    const c = new KrispVoiceIsolation({ apiKey: "k", url }).open((pcm) => heard.push(...pcm));
    await wait(200);
    expect(c.active).toBe(false);
    c.push(frame20ms(9));
    expect(heard).toEqual(Array(320).fill(9));
    c.close();
  });
  it("stops waiting for Krisp when it stops answering", async () => {
    const { url } = await fakeKrisp("silent");
    let clock = 0;
    const heard: number[] = [];
    const c = new KrispVoiceIsolation({ apiKey: "k", url, now: () => clock }).open((pcm) => heard.push(...pcm));
    await wait(200);
    c.push(frame20ms(3)); c.push(frame20ms(3)); // one frame sent, nothing comes back
    clock = 2000;
    c.push(frame20ms(4));
    expect(c.active).toBe(false);
    expect(heard).toEqual(Array(320).fill(4));
    c.close();
  });
});
