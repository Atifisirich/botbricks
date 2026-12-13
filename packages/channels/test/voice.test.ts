import { describe, it, expect } from "vitest";
import { MockVoiceProvider, enforceDisclosure, hasDisclosure, isOptOut, type AgentSnapshot } from "../src";
const agent: AgentSnapshot = { agentId: "a1", version: 1, name: "Fees", openingLine: "Hello", instructions: "", languages: ["en"], fields: [{ key: "promise_date", label: "d", type: "date" }, { key: "paid", label: "p", type: "yes_no" }], outcomes: ["Promised", "Paid"], maxDurationSec: 300, knowledge: [], voicemail: "hangup" };
describe("disclosure", () => {
  it("adds only the recording notice, and never leaves the opening empty", () => {
    expect(enforceDisclosure("Hello", "Sloka School", true)).toBe("Hello This call may be recorded.");
    expect(enforceDisclosure("", "Sloka School", false)).toBe("Hello, this is a call from Sloka School.");
    expect(hasDisclosure("I am Sloka's AI assistant")).toBe(true);
    expect(enforceDisclosure("Hi", "X", true)).toMatch(/recorded/);
    // The script says it in the introduction ("this call is recorded"): the opening must not add an English notice (10 Dec).
    expect(enforceDisclosure("Hello, Atif గారు? నమస్కారం అండి!", "X", true, 'Say: "I\'m Priya from Sloka School, and this call is recorded."')).toBe("Hello, Atif గారు? నమస్కారం అండి!");
    // A script that says it in Telugu letters (11 Dec: the English notice was tacked onto the Telugu opening).
    expect(enforceDisclosure("Hello, Atif గారు? నమస్కారం అండి!", "X", true, '"Thank you అండి! ఈ call record అవుతుంది. మీ పిల్లలు ఏ class లో ఉన్నారు?"')).toBe("Hello, Atif గారు? నమస్కారం అండి!");
    expect(enforceDisclosure("Hi, I am an automated assistant for X.", "X", false)).toBe("Hi, I am an automated assistant for X.");
  });
  it("detects opt-out", () => { expect(isOptOut("please don't call me again")).toBe(true); expect(isOptOut("tell me the fee")).toBe(false); });
});
describe("mock provider", () => {
  it("returns deterministic, schema-shaped results", async () => {
    const p = new MockVoiceProvider();
    const { providerRef } = await p.start({ tenantId: "t", conversationId: "c1", to: "+919876543210", agent, vars: {} });
    const a = await p.fetchResult(providerRef), b = await p.fetchResult(providerRef);
    expect(a).toEqual(b);
    if (a.status === "completed") { expect(Object.keys(a.extracted).sort()).toEqual(["paid", "promise_date"]); expect(agent.outcomes).toContain(a.outcome); }
  });
  it("some calls are unanswered and not connected", async () => {
    const p = new MockVoiceProvider(); let na = 0;
    for (let i = 0; i < 100; i++) { const { providerRef } = await p.start({ tenantId: "t", conversationId: "x" + i, to: "+919876543210", agent, vars: {} }); if ((await p.fetchResult(providerRef)).usage.connected === false) na++; }
    expect(na).toBeGreaterThan(3); expect(na).toBeLessThan(40);
  });
});
describe("disclosure wording", () => {
  it("accepts 'automated AI assistant'", () => { expect(hasDisclosure("Hello, this is an automated AI assistant calling.")).toBe(true); });
});

import { callerSaid } from "../src";
describe("the caller's words, in whatever letters", () => {
  const turns = [{ role: "agent" as const, text: "ఈ నంబర్ కే వాట్సాప్ ఉందా అండి?", at: "" }, { role: "user" as const, text: "Undandi.", at: "" }, { role: "user" as const, text: "Aa undi sir, undi undi.", at: "" }];
  it("finds a Telugu-letter quote of what was written in English letters (12 Dec)", () => {
    expect(callerSaid("ఉందండి", turns)).toBe("Undandi.");
    expect(callerSaid("ఆ ఉంది", turns)).toBe("Aa undi sir, undi undi.");
    expect(callerSaid("Undandi", turns)).toBe("Undandi.");
  });
  it("still never takes the agent's words or something not said", () => {
    expect(callerSaid("వాట్సాప్ ఉందా", turns)).toBeUndefined();
    expect(callerSaid("లేదు", turns)).toBeUndefined();
  });
});
