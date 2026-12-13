import { describe, expect, it } from "vitest";
import { GeminiChat } from "../src/gemini";

const sse = (chunks: object[]) => new Response(new ReadableStream({
  start(c) { for (const x of chunks) c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(x)}\n\n`)); c.enqueue(new TextEncoder().encode("data: [DONE]\n\n")); c.close(); },
}), { status: 200 });

describe("Gemini as the agent's brain", () => {
  it("streams the reply and reports the tokens used", async () => {
    const sent: any[] = [];
    const chat = new GeminiChat({ apiKey: "k", fetchImpl: (async (_u: string, init: any) => { sent.push({ auth: init.headers.Authorization, body: JSON.parse(init.body) });
      return sse([{ choices: [{ delta: { content: "సరే అండి, " } }] }, { choices: [{ delta: { content: "ఏ క్లాస్?" } }] }, { choices: [], usage: { prompt_tokens: 120, completion_tokens: 9 } }]); }) as any });
    const out: any[] = [];
    for await (const d of chat.stream([{ role: "user", content: "hi" }])) out.push(d);
    expect(out.filter(d => d.text).map(d => d.text).join("")).toBe("సరే అండి, ఏ క్లాస్?");
    expect(out.at(-1)).toEqual({ usage: { input: 120, output: 9, cached: undefined } });
    expect(sent[0].auth).toBe("Bearer k");
    expect(sent[0].body).toMatchObject({ model: "gemini-flash-latest", stream: true, reasoning_effort: "none" });
  });
  it("asks again without the thinking setting when a model refuses it", async () => {
    const bodies: any[] = [];
    const chat = new GeminiChat({ apiKey: "k", model: "gemini-pro", fetchImpl: (async (_u: string, init: any) => { const b = JSON.parse(init.body); bodies.push(b);
      return "reasoning_effort" in b ? new Response("reasoning_effort is not supported", { status: 400 }) : sse([{ choices: [{ delta: { content: "ok" } }] }]); }) as any });
    const text: string[] = [];
    for await (const d of chat.stream([{ role: "user", content: "hi" }])) if (d.text) text.push(d.text);
    expect(text).toEqual(["ok"]);
    expect(bodies.map(b => b.reasoning_effort)).toEqual(["none", "minimal", "low", undefined]);
    // Learned once: the next call goes straight to what worked.
    bodies.length = 0;
    for await (const _ of chat.stream([{ role: "user", content: "hi" }])) { /* drain */ }
    expect(bodies).toHaveLength(1);
  });
  it("uses the least thinking a model accepts (13 Dec: full thinking timed out every reply)", async () => {
    const bodies: any[] = [];
    const chat = new GeminiChat({ apiKey: "k", model: "gemini-3-flash-test", fetchImpl: (async (_u: string, init: any) => { const b = JSON.parse(init.body); bodies.push(b);
      return b.reasoning_effort === "none" ? new Response("thinking cannot be disabled for this model", { status: 400 }) : sse([{ choices: [{ delta: { content: "ok" } }] }]); }) as any });
    for await (const _ of chat.stream([{ role: "user", content: "hi" }])) { /* drain */ }
    expect(bodies.map(b => b.reasoning_effort)).toEqual(["none", "minimal"]);
  });
});

import { FallbackChat } from "../src/gemini";
describe("after-call notes fall back to the faster model", () => {
  const slow = { model: "slow", async *stream(_m: unknown, signal?: AbortSignal) { await new Promise((r, j) => { const t = setTimeout(r, 5000); signal?.addEventListener("abort", () => { clearTimeout(t); j(new Error("aborted")); }); }); yield { text: "late" }; } };
  const fast = { model: "fast", async *stream() { yield { text: "quick" }; } };
  it("uses the second model when the first writes nothing in time", async () => {
    const out: string[] = [];
    for await (const d of new FallbackChat(slow as any, fast as any, 50).stream([])) if (d.text) out.push(d.text);
    expect(out).toEqual(["quick"]);
  });
  it("names the model that answered, so it is priced rightly, and takes over when the first refuses", async () => {
    const refused = { model: "refused", async *stream() { throw new Error("429"); } };
    const chat = new FallbackChat(refused as any, fast as any, 50);
    const out: string[] = [];
    for await (const d of chat.stream([])) if (d.text) out.push(d.text);
    expect([out, chat.model]).toEqual([["quick"], "fast"]);
  });
  it("keeps the first model's answer when it is in time", async () => {
    const out: string[] = [];
    for await (const d of new FallbackChat(fast as any, slow as any, 50).stream([])) if (d.text) out.push(d.text);
    expect(out).toEqual(["quick"]);
  });
});

import { llmRupees, rateCard } from "../src/cost";
describe("the cost of reading a call", () => {
  it("counts Gemini's thinking as output, even when it is only in the total", async () => {
    const chat = new GeminiChat({ apiKey: "k", model: "gemini-usage-test", fetchImpl: (async () => sse([{ choices: [{ delta: { content: "ok" } }], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 400 } }])) as any });
    let out = 0;
    for await (const d of chat.stream([{ role: "user", content: "hi" }])) if (d.usage) out = d.usage.output;
    expect(out).toBe(300);
  });
  it("prices notes at full Flash rates", () => {
    expect(llmRupees([{ input: 1_000_000, output: 1_000_000 }], rateCard("gemini-notes", {}))).toBeCloseTo((0.75 + 3.75) * 95, 5);
  });
});
