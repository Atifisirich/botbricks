import { describe, expect, it } from "vitest";
import type { CallContext } from "@botbricks/channels";
import { buildSystemPrompt, speakableNames } from "../src/prompt";

const ctx = (languages: string[], extra: Record<string, string> = {}) => ({
  businessName: "Sloka", vars: { contact_name: "Ravi" },
  agent: { name: "A", instructions: "Invite them.", languages, fields: [], knowledge: [], ...extra },
}) as unknown as CallContext;

describe("call prompt", () => {
  it("keeps everyday English words when speaking Hindi or Telugu, and not for English only", () => {
    const p = buildSystemPrompt(ctx(["hi", "te"]), "Hello", 5);
    expect(p).toContain("When you speak Hindi or Telugu");
    expect(p).toContain("free scholarship test");
    expect(buildSystemPrompt(ctx(["en"]), "Hello", 5)).not.toContain("When you speak");
  });
  it("says Telugu dates the spoken way, without the written ending", () => {
    const p = buildSystemPrompt(ctx(["en", "te"]), "Hello", 5);
    expect(p).toContain("Sunday రోజు");
    expect(p).toContain("never takes the written ending");
  });
  it("asks for a natural, spoken manner", () => {
    expect(buildSystemPrompt(ctx(["en"]), "Hello", 5)).toContain("not a script being read");
  });
  it("includes the builder sections, filled in, only when written", () => {
    const p = buildSystemPrompt(ctx(["en"], { overview: "Scholarship test.", style: "Cheerful with {{contact_name}}.", rules: "Never promise." }), "Hello", 5);
    expect(p).toContain("About this call: Scholarship test.");
    expect(p).toContain("Cheerful with Ravi.");
    expect(p).toContain("Never promise.");
    expect(buildSystemPrompt(ctx(["en"]), "Hello", 5)).not.toContain("About this call");
  });
});

describe("names in capitals", () => {
  it("become ordinary names, so the voice does not spell them", () => {
    expect(speakableNames({ contact_name: "SHRISHA REDDY", parent_name: "K. SRINIVAS" })).toEqual({ contact_name: "Shrisha Reddy", parent_name: "K. Srinivas" });
  });
  it("leaves mixed case and other columns alone", () => {
    expect(speakableNames({ contact_name: "McDonald D'Souza", branch: "MANNEGUDA", contact_name2: "A" })).toEqual({ contact_name: "McDonald D'Souza", branch: "MANNEGUDA", contact_name2: "A" });
  });
});

describe("a call back the person asked for", () => {
  it("is told to say so and not start over", () => {
    expect(buildSystemPrompt(ctx(["en"], {}), "Hello", 5)).not.toContain("call back the person asked for");
    const c = ctx(["en"]); (c as { vars: Record<string, string> }).vars = { contact_name: "Ravi", _callback: "yes" };
    expect(buildSystemPrompt(c, "Hello", 5)).toContain("call back the person asked for");
  });
});
