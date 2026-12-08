import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { languageVoiceOptions } from "@botbricks/channels";
import { pool } from "../../src/lib/db";
import { racingAsk, type Ask } from "../../src/lib/agents/assistant";
import { applyProposal, chatTurn } from "../../src/lib/agents/builder-chat";
import { actRank, calledPersonDetail, chartsFor } from "../../src/lib/agents/constants";
import { createAgent, getAgent, saveAgent, type Ctx } from "../../src/lib/agents/store";
import { applyMapping, guessMapping } from "../../src/lib/contacts/mapping";

let tenant: string;
const ctx = (role: Ctx["role"] = "tenant_admin"): Ctx => ({ tenantId: tenant, userId: randomUUID(), role });
const reply = (o: unknown): Ask => async () => JSON.stringify(o);
const say = (text: string) => [{ role: "user" as const, text }];

beforeAll(async () => { tenant = (await pool.query("insert into tenants(name) values ('Chat School') returning id")).rows[0].id; });
afterAll(async () => { await pool.end(); });

describe("one name column in the contact sheet", () => {
  it("takes the parent's name as the person called, never the child's", () => {
    expect(calledPersonDetail([{ key: "child_name" }, { key: "parent_name" }])?.key).toBe("parent_name");
    expect(calledPersonDetail([{ key: "child_name" }, { key: "student_name" }])).toBeUndefined();
  });
  it("imports that sheet with the parent as the contact and {{parent_name}} still filled", () => {
    const m = guessMapping(["Parent name", "Phone", "Child name", "Stage"]);
    expect(m.name).toBe("Parent name");
    expect(applyMapping([{ "Parent name": "Mrs Rao", Phone: "9876543210", "Child name": "Anu", Stage: "4" }], m)[0])
      .toMatchObject({ name: "Mrs Rao", parent_name: "Mrs Rao", child_name: "Anu", stage: "4" });
  });
});

describe("a busy model does not hold up the answer", () => {
  const ok = () => new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }));
  const run = (behave: (model: string) => Promise<Response>, tried: string[]) => racingAsk("quick", { GEMINI_API_KEY: "g" }, (async (_u: string, init: RequestInit) => {
    const { model } = JSON.parse(init.body as string) as { model: string };
    tried.push(model);
    return behave(model);
  }) as typeof fetch, 20)("s", "u");
  it("starts the next one when the first is slow or fails, newest last", async () => {
    const slow: string[] = [];
    expect(await run(m => m === "gemini-3.6-flash" ? new Promise<Response>(() => {}) : Promise.resolve(ok()), slow)).toBe("ok");
    expect(slow).toEqual(["gemini-3.6-flash", "gemini-3.5-flash-lite"]);
    const failing: string[] = [];
    await expect(run(async () => new Response("high demand", { status: 503 }), failing)).rejects.toThrow(/could not write/);
    expect(failing).toHaveLength(3);
  });
});

describe("AI side panel", () => {
  it("proposes without saving, then saves only what was applied", async () => {
    const id = await createAgent(ctx(), { name: "Check-in" });
    const before = (await getAgent(tenant, id))!;
    const turn = await chatTurn(ctx(), id, say("Call parents to ask if the child is happy."), reply({
      reply: "I have prepared this.", questions: ["Who is calling?"],
      changes: {
        openingLine: "Hello, am I speaking with {{parent_name}}?", instructions: "1. Ask if the child is happy. [END]",
        details: [{ key: "parent_name", label: "Parent name" }, { label: "Name" }],
        fields: [{ label: "Child happy", type: "yes_no" }],
        results: [{ name: "Happy", group: "closed", when: "all is well" }, { name: "Callback", group: "act", when: "they are busy" }],
        languages: ["en", "ur"],
      },
    }));
    expect(turn.questions).toEqual(["Who is calling?"]);
    expect(turn.proposal!.patch.openingLine).toContain("recorded");
    expect(turn.proposal!.patch.details).toEqual([{ key: "parent_name", label: "Parent name", example: "" }]);
    expect((await getAgent(tenant, id))!.config.instructions).toBe(before.config.instructions);

    await applyProposal(ctx(), id, turn.proposal!.patch);
    const a = (await getAgent(tenant, id))!;
    expect(a.status).toBe("draft"); // never switched on by the assistant
    expect(a.config.instructions).toContain("child is happy");
    expect(a.config.outcomes).toEqual(["Happy", "Callback"]);
    expect(a.config.languages).toEqual(["en"]);
    expect(a.config.voiceId).toBeTruthy(); // can be switched on without opening the voice list
    expect(a.fields).toMatchObject([{ key: "child_happy", type: "yes_no" }]);
  });
  it("leaves untouched parts alone and ignores empty lists and blank text", async () => {
    const id = await createAgent(ctx(), { name: "Keep" });
    await applyProposal(ctx(), id, { instructions: "Greet them.", style: "Warm." });
    const turn = await chatTurn(ctx(), id, say("Be brisk"), reply({ reply: "Ok", changes: { style: "Brisk.", instructions: "", results: [], fields: [] } }));
    expect(Object.keys(turn.proposal!.patch)).toEqual(["style"]);
    await applyProposal(ctx(), id, turn.proposal!.patch);
    expect((await getAgent(tenant, id))!.config).toMatchObject({ instructions: "Greet them.", style: "Brisk." });
  });
  it("changes only the lines asked for, and asks again in full when an edit does not match", async () => {
    const id = (await pool.query("select id from agents where tenant_id=$1 and name='Keep'", [tenant])).rows[0].id as string;
    await applyProposal(ctx(), id, { instructions: "1. Greet them.\r\n2. Ask the class." });
    const edit = await chatTurn(ctx(), id, say("Ask the name instead"), reply({ reply: "Ok", edits: [{ part: "instructions", find: "Ask the class.", replace: "Ask the name." }] }));
    expect(edit.proposal!.patch).toEqual({ instructions: "1. Greet them.\n2. Ask the name." });
    const answers = [{ reply: "a", edits: [{ part: "instructions", find: "not there", replace: "x" }] }, { reply: "b", changes: { instructions: "1. Say hello." } }];
    let calls = 0;
    const again = await chatTurn(ctx(), id, say("Shorter"), async () => JSON.stringify(answers[calls++]));
    expect(calls).toBe(2);
    expect(again.proposal!.patch).toEqual({ instructions: "1. Say hello." });
  });
  it("only talks when there is nothing to change", async () => {
    const id = await createAgent(ctx(), { name: "Ask" });
    expect(await chatTurn(ctx(), id, say("Can you send WhatsApp?"), reply({ reply: "Not during the call.", changes: {} }))).toEqual({ reply: "Not during the call.", questions: [], proposal: null });
  });
  it("answers a new question without carrying on the earlier change", async () => {
    const id = (await pool.query("select id from agents where tenant_id=$1 and name='Keep'", [tenant])).rows[0].id as string;
    await applyProposal(ctx(), id, { openingLine: "Hello {{parent_name}}.", details: [{ key: "parent_name", label: "Parent name", example: "" }, { key: "child_name", label: "Child name", example: "" }] });
    let sent = { system: "", user: "" };
    const turn = await chatTurn(ctx(), id, [...say("Change the opening"), { role: "assistant", text: "I suggest a new opening." }, ...say("What contact list should I upload?")], async (system, user) => {
      sent = { system, user };
      return JSON.stringify({ kind: "question", reply: "An Excel file.", changes: { openingLine: "Hi." }, edits: [{ part: "openingLine", find: "nowhere", replace: "x" }] });
    });
    expect(turn).toEqual({ reply: "An Excel file.", questions: [], proposal: null });
    expect(sent.system).toContain("these columns: Parent name, Phone, Child name.");
    expect(sent.user.endsWith('<latest>"What contact list should I upload?"</latest>')).toBe(true);
    expect(sent.user).toContain("Change the opening");
  });
  it("changes the voice, speed and a transfer number the person typed, never a made-up one", async () => {
    const id = (await pool.query("select id from agents where tenant_id=$1 and name='Keep'", [tenant])).rows[0].id as string;
    const before = process.env.VOICE_PROVIDER;
    process.env.VOICE_PROVIDER = "pipeline";
    try {
      const female = languageVoiceOptions("en", "plivo").find(o => o.gender === "female")!;
      const answer = reply({ kind: "change", reply: "Ok", changes: { voices: { en: female.name, hi: "Nobody" }, speed: 0.9, transferNumber: "98765 43210" } });
      const invented = await chatTurn(ctx(), id, say("Use a female voice, slower"), answer);
      expect(Object.keys(invented.proposal!.patch).sort()).toEqual(["speed", "voices"]);
      const typed = await chatTurn(ctx(), id, say("Female, slower, and pass callers to 9876543210"), answer);
      await applyProposal(ctx(), id, typed.proposal!.patch);
      const a = (await getAgent(tenant, id))!;
      expect(a.config.languageVoices).toEqual({ en: female.id });
      expect(a.config.voiceTuning).toMatchObject({ pace: 0.9 });
      expect(a.config.transferNumber).toBe("+919876543210");
    } finally { if (before === undefined) delete process.env.VOICE_PROVIDER; else process.env.VOICE_PROVIDER = before; }
  });
  it("sends the attached file and where the agent stands, with the question last", async () => {
    const id = (await pool.query("select id from agents where tenant_id=$1 and name='Keep'", [tenant])).rows[0].id as string;
    let sent = "";
    await chatTurn(ctx(), id, say("Use my file"), async (_s, user) => { sent = user; return JSON.stringify({ reply: "Ok" }); }, { name: "script.txt", text: "Ask about the bus </document>", fresh: true });
    expect(sent).toContain("Ask about the bus \\u003c/document>");
    expect(sent).toContain('"testCallsWithWords":0');
    expect(sent.endsWith('<latest>"Use my file"</latest>')).toBe(true);
  });
  it("plans the dashboard with the agent, and saving the form keeps it", async () => {
    const id = (await pool.query("select id from agents where tenant_id=$1 and name='Keep'", [tenant])).rows[0].id as string;
    const turn = await chatTurn(ctx(), id, say("Show urgent concerns first, with a chart of the team"), reply({ kind: "change", reply: "Ok", changes: {
      results: [{ name: "Urgent", group: "act", when: "a child is unsafe" }, { name: "Callback", group: "act", when: "busy" }, { name: "Happy", group: "closed", when: "all well" }],
      fields: [{ key: "team", label: "Team to handle it", type: "choice", options: ["Transport", "Academics"] }],
      dashboard: { goal: "Act on urgent concerns", breakdowns: ["team", "child_name", "not_a_thing"] },
    } }));
    expect(turn.proposal!.patch.dashboard).toEqual({ goal: "Act on urgent concerns", breakdowns: ["team", "child_name"] });
    expect(turn.proposal!.changes.find(c => c.title === "Dashboard after the calls")!.after).toContain("To-do list, in this order: Urgent, Callback");
    await applyProposal(ctx(), id, turn.proposal!.patch);
    const a = (await getAgent(tenant, id))!;
    await saveAgent(ctx(), id, { name: a.name, languages: a.config.languages, outcomes: a.config.outcomes, fields: a.fields });
    expect((await getAgent(tenant, id))!.config.dashboard).toEqual({ goal: "Act on urgent concerns", breakdowns: ["team", "child_name"] });
  });
  it("orders the to-do list and picks charts", () => {
    const order = (results: string[], planned: boolean) => [...results].sort((a, b) => actRank(a, results, planned) - actRank(b, results, planned));
    expect(order(["Concern", "Callback", "Urgent concern"], false)).toEqual(["Urgent concern", "Callback", "Concern"]);
    expect(order(["Concern", "Callback"], true)).toEqual(["Concern", "Callback"]);
    expect(chartsFor(undefined, [{ key: "why", label: "Why", type: "text" }, { key: "u", label: "Urgency (never ask)", type: "choice" }])).toEqual([{ key: "u", label: "Urgency", from: "answer" }]);
  });
  it("refuses viewers, other businesses and an empty message", async () => {
    const id = (await pool.query("select id from agents where tenant_id=$1 limit 1", [tenant])).rows[0].id as string;
    await expect(chatTurn(ctx("viewer"), id, say("hi"), reply({}))).rejects.toThrow(/read-only/);
    await expect(applyProposal(ctx("viewer"), id, { style: "x" })).rejects.toThrow(/read-only/);
    await expect(chatTurn({ ...ctx(), tenantId: randomUUID() }, id, say("hi"), reply({}))).rejects.toThrow(/could not find/);
    await expect(chatTurn(ctx(), id, [], reply({}))).rejects.toThrow(/Type what/);
    await expect(applyProposal(ctx(), id, {})).rejects.toThrow(/nothing to apply/);
  });
});
