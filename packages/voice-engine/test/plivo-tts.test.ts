import { describe, expect, it } from "vitest";
import { PlivoTts } from "../src";

const reply = (status: number, body: Uint8Array | string) => (async () => new Response(body as BodyInit, { status })) as unknown as typeof fetch;

describe("PlivoTts", () => {
  it("asks for raw 16-bit audio and returns the samples", async () => {
    let sent: { url: string; body: Record<string, unknown> } | undefined;
    const tts = new PlivoTts({ authId: "ID", authToken: "T", pace: 2, fetchImpl: (async (url: string, init: RequestInit) => {
      sent = { url, body: JSON.parse(init.body as string) };
      return new Response(new Uint8Array([1, 0, 255, 255]));
    }) as unknown as typeof fetch });
    const pcm = await tts.synthesize("hello", { language: "te-IN", speaker: "voice1", rate: 16000 });
    expect([...pcm]).toEqual([1, -1]);
    expect(sent!.url).toBe("https://api.plivo.com/v1/Account/ID/TTS/");
    expect(sent!.body).toMatchObject({ voice_id: "voice1", language: "te", pace: 1.2, output_format: { container: "raw", encoding: "pcm_s16le", sample_rate: 16000 } });
  });
  it("reports a refusal with its status", async () => {
    const tts = new PlivoTts({ authId: "ID", authToken: "T", fetchImpl: reply(401, "no") });
    await expect(tts.synthesize("hi", { language: "en-IN", speaker: "v", rate: 16000 })).rejects.toMatchObject({ status: 401 });
  });
});
