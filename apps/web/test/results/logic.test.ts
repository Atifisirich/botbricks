import { describe, expect, it } from "vitest";
import { applyResultLogic, fieldBacked, judgeResult, UNCLEAR, type ResultLogic, type Turn } from "@botbricks/channels";
import { overdueBy } from "../../src/lib/dashboards/board";

const user = (...texts: string[]): Turn[] => texts.map(text => ({ role: "user", text, at: "x" }));
const agent = (text: string): Turn => ({ role: "agent", text, at: "x" });
const rating = { type: "rating" as const };

const LOGIC: ResultLogic = {
  keep: ["Callback", "Wrong number", "Do not call"],
  rules: [
    { result: "Urgent concern", all: [{ field: "urgency", is: ["URGENT"] }], why: "Marked urgent: {concern_detail}" },
    { result: "Concern needs follow-up", all: [{ field: "concern_raised", yes: true }], why: "Concern: {concern_detail}" },
    { result: "Concern needs follow-up", all: [{ field: "overall_rating", atMost: 3 }], why: "Rating {overall_rating} out of 5" },
    { result: "Happy with a suggestion", all: [{ field: "overall_rating", atLeast: 4 }, { field: "improvement_area", filled: true }], why: "Rating {overall_rating}. Suggestion: {improvement_area}" },
    { result: "Happy, no concern", all: [{ field: "overall_rating", atLeast: 4 }, { field: "concern_raised", yes: false }], why: "Rating {overall_rating} out of 5, no concern" },
  ],
  alert: ["Urgent concern"],
};

describe("results worked out from the answers", () => {
  it("puts the same answers in the same list every time", () => {
    const a = { overall_rating: 5, concern_raised: false };
    expect(applyResultLogic(LOGIC, a)).toEqual({ outcome: "Happy, no concern", why: "Rating 5 out of 5, no concern" });
    expect(applyResultLogic(LOGIC, a)).toEqual(applyResultLogic(LOGIC, { ...a }));
  });

  it("a low rating is a concern even when the parent said no concern", () => {
    expect(applyResultLogic(LOGIC, { overall_rating: 2, concern_raised: false }).outcome).toBe("Concern needs follow-up");
  });

  it("the first rule wins, so urgent beats concern", () => {
    const r = applyResultLogic(LOGIC, { urgency: "URGENT", concern_raised: true, concern_detail: "bullying", overall_rating: 1 });
    expect(r).toEqual({ outcome: "Urgent concern", why: "Marked urgent: bullying" });
  });

  it("a happy parent with a suggestion is not lost in the happy list", () => {
    expect(applyResultLogic(LOGIC, { overall_rating: 4, concern_raised: false, improvement_area: "more sports" }).outcome).toBe("Happy with a suggestion");
  });

  it("no usable answers means Unclear, never a guess", () => {
    expect(applyResultLogic(LOGIC, {}).outcome).toBe(UNCLEAR);
    expect(applyResultLogic(LOGIC, { concern_raised: false }).outcome).toBe(UNCLEAR);
    expect(applyResultLogic({ ...LOGIC, fallback: "Check" }, {}).outcome).toBe("Check");
  });

  it("results the caller's words decide are kept as the reader chose them", () => {
    const ai = { outcome: "Callback", said: "call me tomorrow" };
    expect(applyResultLogic(LOGIC, { overall_rating: 1 }, ai)).toBe(ai);
  });

  it("a closed reading gives way when the caller said yes to the offer, but do-not-call never does (11 Dec)", () => {
    const logic: ResultLogic = { keep: ["Already registered", "Do Not Call"], rules: [{ all: [{ field: "whatsapp_confirmed", yes: true }], result: "Interested - send WhatsApp link" }] };
    const rules = { "Already registered": { group: "closed" as const, when: "x", proof: true }, "Do Not Call": { group: "closed" as const, when: "x", proof: false } };
    expect(applyResultLogic(logic, { whatsapp_confirmed: true }, { outcome: "Already registered" }, rules).outcome).toBe("Interested - send WhatsApp link");
    expect(applyResultLogic(logic, { whatsapp_confirmed: true }, { outcome: "Do Not Call" }, rules).outcome).toBe("Do Not Call");
    expect(applyResultLogic(logic, {}, { outcome: "Already registered" }, rules).outcome).toBe("Already registered");
  });

  it("a result the reader chose that is not a kept one is ignored in favour of the answers", () => {
    expect(applyResultLogic(LOGIC, { overall_rating: 5, concern_raised: false }, { outcome: "Urgent concern", said: "x" }).outcome).toBe("Happy, no concern");
  });
});

describe("answers that need the caller's own words", () => {
  it("accepts a rating the caller said", () => {
    expect(fieldBacked(rating, 4, "four out of five", user("It was four out of five."))).toBe(true);
  });
  it("accepts a bare number or a pressed key", () => {
    expect(fieldBacked(rating, 3, "", user("3"))).toBe(true);
  });
  it("rejects a rating nobody said (the invented 5)", () => {
    expect(fieldBacked(rating, 5, "five", user("We have an EMI to pay this month."))).toBe(false);
    expect(fieldBacked(rating, 5, "", user("hmm", "okay"))).toBe(false);
  });
  it("accepts a rating the agent read back and the caller agreed to", () => {
    expect(fieldBacked(rating, 4, "", [...user("it is good"), agent("So that is 4 out of 5, is that right?"), ...user("yes")])).toBe(true);
  });
  it("does not accept the question itself as agreement", () => {
    expect(fieldBacked(rating, 4, "", [agent("On a scale of 1 to 5, how would you rate 4?"), ...user("hmm")])).toBe(false);
  });
  it("text answers need a quote the caller really said", () => {
    expect(fieldBacked({ type: "text" }, "transport", "the bus is late", user("The bus is late every day."))).toBe(true);
    expect(fieldBacked({ type: "text" }, "transport", "the bus is late", user("Everything is fine."))).toBe(false);
  });
});

describe("put-off words for callbacks", () => {
  it("catches the ways parents really ask to be called later", () => {
    for (const t of ["Not right now, I am driving.", "Call me on Sunday.", "Can you call in an hour?", "Call me next week."])
      expect(judgeResult("Callback", t, user(t), ["Callback", "Other"])?.outcome, t).toBe("Callback");
  });
  it("still refuses a bare yes", () => {
    expect(judgeResult("Callback", "Yes", user("Yes."), ["Callback"]).outcome).toBe(UNCLEAR);
  });
});

describe("late follow-ups", () => {
  const at = new Date("2026-12-09T08:00:00Z"); // 1:30 pm in India
  it("is on time until the end of the due day", () => {
    expect(overdueBy(at, 0, new Date("2026-12-09T17:00:00Z"))).toBe(0); // 10:30 pm the same day
    expect(overdueBy(at, 2, new Date("2026-12-11T17:00:00Z"))).toBe(0);
  });
  it("counts whole days after that, in India time", () => {
    expect(overdueBy(at, 0, new Date("2026-12-09T19:00:00Z"))).toBe(1); // 12:30 am next day in India
    expect(overdueBy(at, 2, new Date("2026-12-13T05:00:00Z"))).toBe(2);
  });
});

describe("Priya: interested only when the parent said yes to the link", () => {
  const PRIYA: ResultLogic = {
    keep: ["Callback", "Wants a person", "Not interested", "No eligible child", "Already registered", "Do Not Call", "Wrong number"],
    rules: [{ result: "Interested - send WhatsApp link", all: [{ field: "whatsapp_confirmed", yes: true }], why: "Said yes to the link on WhatsApp: {whatsapp_number}" }],
  };
  it("a confirmed WhatsApp number is interested, with the number in the reason", () => {
    expect(applyResultLogic(PRIYA, { whatsapp_confirmed: true, whatsapp_number: "6305655342", child_class: 4 }))
      .toEqual({ outcome: "Interested - send WhatsApp link", why: "Said yes to the link on WhatsApp: 6305655342" });
  });
  it("a parent who only listened or said yes to 'a minute?' is not interested", () => {
    expect(applyResultLogic(PRIYA, { eligible_child: true }).outcome).toBe(UNCLEAR);
    expect(applyResultLogic(PRIYA, { whatsapp_confirmed: false }).outcome).toBe(UNCLEAR);
    expect(applyResultLogic(PRIYA, {}, { outcome: "Interested - send WhatsApp link", said: "yes" }).outcome).toBe(UNCLEAR);
  });
  it("a callback, a wrong number and a refusal stay as the parent's words decided", () => {
    expect(applyResultLogic(PRIYA, { whatsapp_confirmed: true }, { outcome: "Do Not Call", said: "do not call me" }).outcome).toBe("Do Not Call");
    expect(applyResultLogic(PRIYA, {}, { outcome: "Callback", said: "call after 5" }).outcome).toBe("Callback");
  });
});
