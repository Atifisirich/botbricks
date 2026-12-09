import { describe, expect, it } from "vitest";
import { callerSaid, defaultRule, judgeResult, UNCLEAR, type Turn } from "@botbricks/channels";
import { currentName, timeOrder, toDo, view, type Bucket, type Person } from "../../src/lib/dashboards/buckets";
import { applyMapping } from "../../src/lib/contacts/mapping";
import { toAgentInput } from "../../src/lib/agents/assistant";

const said = (...texts: string[]): Turn[] => texts.map(text => ({ role: "user", text, at: "x" }));
const OUTCOMES = ["Callback", "Interested - send WhatsApp link", "Not interested"];

describe("result rules", () => {
  it("needs the caller's own words", () => {
    expect(judgeResult("Callback", "call me after 5", said("I am busy, please call me after 5."), OUTCOMES)).toEqual({ outcome: "Callback", said: "I am busy, please call me after 5." });
    expect(judgeResult("Callback", "call me tomorrow", said("Yes."), OUTCOMES)).toEqual({ outcome: UNCLEAR });
    expect(judgeResult("Callback", "Yes", said("Yes."), OUTCOMES)).toEqual({ outcome: UNCLEAR });
    expect(judgeResult("Callback", "I'll speak to you later", said("In office. I'll speak to you later, okay?"), OUTCOMES).outcome).toBe("Callback");
    expect(judgeResult("none", "later", said("later"), OUTCOMES)).toEqual({ outcome: UNCLEAR });
    // Whole words only.
    expect(callerSaid("no", said("I know now"))).toBeUndefined();
  });
  it("never takes a result from an answering machine", () => {
    const machine = said("When you have finished recording you may hang up.");
    expect(judgeResult("Do Not Call", undefined, machine, ["Do Not Call"])).toEqual({ outcome: UNCLEAR });
    expect(judgeResult("Not interested", "you may hang up", machine, OUTCOMES)).toEqual({ outcome: UNCLEAR });
  });
  it("can be told not to ask for proof", () => {
    expect(judgeResult("Not interested", undefined, [], OUTCOMES, { "Not interested": { group: "closed", when: "x", proof: false } })).toEqual({ outcome: "Not interested" });
  });
  it("starts each result in the right group", () => {
    expect(["Not interested", "Wrong number", "Do Not Call", "No eligible child", "Already paid"].map(n => defaultRule(n).group)).toEqual(["closed", "closed", "closed", "closed", "closed"]);
    expect(["Callback", "Wants a person", "Interested"].map(n => defaultRule(n).group)).toEqual(["act", "act", "act"]);
  });
});

describe("to-do list", () => {
  const bucket = (label: string, group: Bucket["group"]): Bucket => ({ key: `o:${label}`, label, group, count: 0 });
  const person = (name: string, b: string, callbackTime: string | null = null, actioned = false) =>
    ({ name, bucket: `o:${b}`, callbackTime, actioned }) as Person;
  const buckets = [bucket("Callback", "act"), bucket("Interested", "act"), bucket("Not interested", "no")];
  const people = [person("yes", "Interested"), person("later", "Callback"), person("six", "Callback", "6 pm"), person("five", "Callback", "after 5"), person("done", "Callback", "10 am", true), person("no", "Not interested")];

  it("puts callbacks first, earliest time first, and leaves out finished people", () => {
    expect(toDo(people, buckets).map(p => p.name)).toEqual(["five", "six", "later", "yes"]);
    expect(view(people, buckets, { details: {} }).map(p => p.name)).toEqual(["five", "six", "later", "yes"]);
    expect(view(people, buckets, { bucket: "done", details: {} }).map(p => p.name)).toEqual(["done"]);
    expect(view(people, buckets, { bucket: "all", details: {} })).toHaveLength(6);
    expect(timeOrder("Evening around 5")).toBe(17 * 60);
    expect(timeOrder("11")).toBe(11 * 60);
  });
  it("counts older wording under today's result", () => {
    expect(currentName("Interested – link sent", OUTCOMES)).toBe("Interested - send WhatsApp link");
    expect(currentName("Interested", OUTCOMES)).toBe("Interested - send WhatsApp link");
    expect(currentName("Not interested", OUTCOMES)).toBe("Not interested");
    expect(currentName("Something old", OUTCOMES)).toBe("Something old");
  });
});

describe("details", () => {
  it("keeps the name column usable under its own heading", () => {
    const [row] = applyMapping([{ "Parent Name": "Shabnam", Phone: "9876543210", Stage: "Stage 1" }], { name: "Parent Name", phone: "Phone", custom: { Stage: "stage" } });
    expect(row).toMatchObject({ name: "Shabnam", parent_name: "Shabnam", stage: "Stage 1" });
  });
  it("saves the drafted agent's details and result rules", () => {
    const input = toAgentInput({ instructions: "1. Invite.", results: [{ name: "Attending", group: "act", when: "They say they will come." }, { name: "Not coming", group: "closed", when: "They say no." }] }, ["en"], ["Student name", "Name"]);
    expect(input.outcomes).toEqual(["Attending", "Not coming"]);
    expect(input.details).toEqual([{ key: "student_name", label: "Student name", example: "" }]);
    expect(input.resultRules?.["Not coming"]).toMatchObject({ group: "closed", proof: true });
  });
});
