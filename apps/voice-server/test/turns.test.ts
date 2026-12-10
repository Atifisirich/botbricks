import { describe, expect, it } from "vitest";
import { cutSpoken, isBackchannel, looksUnfinished, realWords } from "../src/turns";

describe("looksUnfinished", () => {
  it("waits when a thought is plainly open", () => {
    for (const t of ["My son is in", "He studies in fourth class and", "Actually,", "umm", "Mera beta chauthi class mein", "I was thinking...", "Hmm…"]) expect(looksUnfinished(t), t).toBe(true);
  });
  it("answers at once when the thought is whole", () => {
    for (const t of ["Fourth class.", "Yes", "No", "Which campus is it?", "Haan ji.", "He is in fourth class", "Okay, thank you!", "Not now"]) expect(looksUnfinished(t), t).toBe(false);
  });
  it("never waits on nothing", () => { expect(looksUnfinished("")).toBe(false); expect(looksUnfinished("  ")).toBe(false); });
});

describe("isBackchannel", () => {
  it("knows a sound of listening", () => {
    for (const t of ["Hmm.", "mm-hmm", "uh", "Okay.", "achha", "Hmm, okay", "", "…"]) expect(isBackchannel(t), t).toBe(true);
  });
  it("treats words and answers as real", () => {
    for (const t of ["Wait", "No", "Yes please", "I did not understand", "Which campus?", "ok but when is the test"]) expect(isBackchannel(t), t).toBe(false);
  });
});

describe("cutSpoken", () => {
  const said = "Great! The test is on Sunday at ten. I can have a senior counsellor send you the link on WhatsApp. Would that be okay?";
  it("keeps whole words up to the point she reached", () => {
    const out = cutSpoken(said, 0.5);
    expect(out.endsWith("…")).toBe(true);
    expect(said.startsWith(out.slice(0, -1))).toBe(true);
    expect(out.length).toBeLessThan(said.length);
  });
  it("leaves a fully spoken reply alone", () => { expect(cutSpoken(said, 1)).toBe(said); expect(cutSpoken(said, 0.99)).toBe(said); });
  it("keeps nothing if she had not started", () => { expect(cutSpoken(said, 0)).toBe("…"); });
  it("does not end half way through a word", () => { expect(cutSpoken("Hello wonderful people", 0.5)).toBe("Hello…"); });
});

describe("go on words while she talks (Tukkuguda campaign, 10 Dec)", () => {
  it("'Boliye', 'Cheppandi', 'Hello', 'Ji', 'Yes', 'Mm' and 'Jao' do not stop her", () => {
    for (const t of ["Boliye.", "Cheppandi.", "చెప్పండి", "Hello.", "Ji ji", "बोलिए", "Yes.", "Mm.", "Jao.", "Avunu", "Haan ji"]) expect(isBackchannel(t)).toBe(true);
    expect(isBackchannel("Yes, fourth class")).toBe(false);
  });
  it("a single word of background talk is not enough to stop her", () => {
    expect(realWords("Window")).toBe(1);
    expect(realWords("window lag gaya")).toBe(3);
    expect(realWords("hmm boliye")).toBe(0);
  });
});
