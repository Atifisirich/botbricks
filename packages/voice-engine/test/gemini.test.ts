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
    expect(bodies).toHaveLength(2);
  });
});
