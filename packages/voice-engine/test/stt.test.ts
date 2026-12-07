import { describe, expect, it } from "vitest";
import { SarvamStt } from "../src/sarvam";

const run = async (statuses: number[]) => {
  const sent: (string | null)[] = [];
  let i = 0;
  const stt = new SarvamStt({ apiKey: "k", fetchImpl: (async (_url: string, init: RequestInit) => {
    sent.push((init.body as FormData).get("keyterms") as string | null);
    const status = statuses[i++] ?? 200;
    return new Response(JSON.stringify(status === 200 ? { transcript: "hello", language_code: "en-IN" } : { error: { message: "bad keyterms" } }), { status });
  }) as typeof fetch });
  const out = await stt.transcribe(new Int16Array(160), 16000, { language: "en-IN", hints: ["Sloka School", "Atif", "atif ", "Sloka School"] });
  return { out, sent };
};

describe("speech-to-text word list", () => {
  it("never sends the same term twice", async () => {
    const r = await run([200]);
    expect(JSON.parse(r.sent[0]!)).toEqual(["Sloka School", "Atif"]);
  });
  it("sends the audio again without the list if it is rejected", async () => {
    const r = await run([400, 200]);
    expect(r.out.text).toBe("hello");
    expect(r.sent).toHaveLength(2);
    expect(r.sent[1]).toBeNull();
  });
});
