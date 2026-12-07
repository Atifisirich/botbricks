import { describe, expect, it } from "vitest";
import { PlivoTts, SarvamTts } from "../src";

const tune = { pace: 1.5, volume: 1.4, pitch: 0.2, expressiveness: 0.9 };
const opts = { language: "hi-IN", speaker: "shubh", rate: 16000, tune };
const wav = () => new Response(JSON.stringify({ audios: [Buffer.alloc(64).toString("base64")] }));

describe("voice settings", () => {
  it("sends all four to Sarvam, and speaks plainly if they are refused", async () => {
    const sent: Record<string, unknown>[] = [];
    const doFetch = (async (_u: string, init: RequestInit) => {
      sent.push(JSON.parse(init.body as string));
      return sent.length === 1 ? new Response("{}", { status: 400 }) : wav();
    }) as typeof fetch;
    await new SarvamTts({ apiKey: "k", fetchImpl: doFetch }).synthesize("hello", opts);
    expect(sent[0]).toMatchObject({ pace: 1.5, loudness: 1.4, pitch: 0.2, temperature: 0.9 });
    expect(sent[1]).not.toHaveProperty("pitch");
  });
  it("sends Plivo only what it accepts, within its limits", async () => {
    let body: Record<string, unknown> = {};
    const doFetch = (async (_u: string, init: RequestInit) => { body = JSON.parse(init.body as string); return new Response(new Uint8Array(64)); }) as typeof fetch;
    await new PlivoTts({ authId: "a", authToken: "t", fetchImpl: doFetch }).synthesize("hello", opts);
    expect(body).toMatchObject({ pace: 1.2, volume: 1.4 });
    expect(body).not.toHaveProperty("pitch");
  });
});
