import { describe, it, expect } from "vitest";
import {
  validateDefinition, matchTrigger, evalRules, compare, renderTemplate, waitUntil, latestScheduleSlot, nextCallingWindowStart, istAt,
  nextStep, linearize, emptyState, retryAt, MAX_STEP_ATTEMPTS, dedupeKey, scheduleDedupeKey, dryRun, resolveWhatsAppSender, RecordingWhatsAppSender,
  WORKFLOW_TEMPLATES, describeDefinition, type Definition, type RunContext, type Step,
} from "../src/index";

const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222", L = "33333333-3333-4333-8333-333333333333";
const def = (over: Record<string, unknown> = {}): Definition => {
  const r = validateDefinition({ trigger: { type: "conversation.completed" }, steps: [{ id: "s1", type: "tag", action: "add", tag: "x" }], ...over });
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r.definition;
};
const ctx = (over: Partial<RunContext> = {}): RunContext => ({
  eventType: "conversation.completed", status: "completed", outcome: "Promised to pay", channel: "voice", agentId: A, campaignId: B, conversationId: "c1",
  extracted: { will_pay: "Yes", amount: "5,000", promise_date: "2026-12-10" },
  contact: { id: "k1", name: "Ravi", phone: "+919876543210", tags: ["fees", "grade 5"], list_id: L, custom: { fee_due: "5000" }, no_answer_count: 2 },
  call: { attempt: 2 }, ...over,
});

describe("definition validation", () => {
  it("accepts a full definition and fills defaults", () => {
    const d = def({ conditions: { rules: [{ field: "extracted.will_pay", op: "eq", value: "yes" }] } });
    expect(d.schemaVersion).toBe(1);
    expect(d.trigger.type === "conversation.completed" && d.trigger.agentIds).toEqual([]);
    expect(d.conditions?.match).toBe("all");
  });
  it("rejects unknown keys, missing values, bad times and bad fields with readable errors", () => {
    const r1 = validateDefinition({ trigger: { type: "conversation.completed", hack: 1 }, steps: [{ id: "a", type: "tag", action: "add", tag: "x" }] });
    expect(r1.ok).toBe(false);
    const r2 = validateDefinition({ trigger: { type: "manual" }, steps: [{ id: "a", type: "wait", mode: "next_day_at" }] });
    expect(r2.ok).toBe(false); if (!r2.ok) expect(r2.errors).toContain("Pick a time.");
    const r3 = validateDefinition({ trigger: { type: "schedule", frequency: "daily", time: "25:00" }, steps: [{ id: "a", type: "email", to: "admins", subject: "s", message: "m" }] });
    expect(r3.ok).toBe(false);
    const r4 = validateDefinition({ trigger: { type: "conversation.completed", fields: [{ field: "password", op: "eq", value: "x" }] }, steps: [{ id: "a", type: "tag", action: "add", tag: "x" }] });
    expect(r4.ok).toBe(false); if (!r4.ok) expect(r4.errors).toContain("Pick a field from the list.");
    const r5 = validateDefinition({ trigger: { type: "manual" }, steps: [{ id: "a", type: "launch_rocket" }] });
    expect(r5.ok).toBe(false); if (!r5.ok) expect(r5.errors).toContain("Unknown step type.");
    const r6 = validateDefinition({ trigger: { type: "manual" }, steps: [] });
    expect(r6.ok).toBe(false);
  });
  it("rejects contact steps on triggers without a contact, duplicate ids, nested branches, too-long waits and empty weekly days", () => {
    const sched = validateDefinition({ trigger: { type: "schedule", frequency: "daily", time: "09:00" }, steps: [{ id: "c", type: "call", agentId: A }] });
    expect(sched.ok).toBe(false); if (!sched.ok) expect(sched.errors[0]).toMatch(/needs a contact/);
    const dup = validateDefinition({ trigger: { type: "manual" }, steps: [{ id: "a", type: "tag", action: "add", tag: "x" }, { id: "a", type: "tag", action: "remove", tag: "x" }] });
    expect(dup.ok).toBe(false);
    const nested = validateDefinition({ trigger: { type: "manual" }, steps: [{ id: "b", type: "branch", rules: [{ field: "outcome", op: "not_empty" }], then: [{ id: "b2", type: "branch", rules: [{ field: "outcome", op: "not_empty" }] }] }] });
    expect(nested.ok).toBe(false);
    const long = validateDefinition({ trigger: { type: "manual" }, steps: [{ id: "w", type: "wait", mode: "for", amount: 31, unit: "days" }] });
    expect(long.ok).toBe(false);
    const weekly = validateDefinition({ trigger: { type: "schedule", frequency: "weekly", time: "09:00", days: [] }, steps: [{ id: "e", type: "email", to: "admins", subject: "s", message: "m" }] });
    expect(weekly.ok).toBe(false);
    const mark = validateDefinition({ trigger: { type: "contact.added", listIds: [L] }, steps: [{ id: "m", type: "mark_result" }] });
    expect(mark.ok).toBe(false);
  });
  it("normalises tags and accepts every starter template once its blanks are filled", () => {
    const d = def({ steps: [{ id: "t", type: "tag", action: "add", tag: "  Promised_To_Pay " }] });
    expect((d.steps[0] as { tag: string }).tag).toBe("promised_to_pay");
    for (const t of WORKFLOW_TEMPLATES) {
      const filled = JSON.parse(JSON.stringify(t.definition).replace(/"agentId":""/g, `"agentId":"${A}"`).replace(/"webhookId":""/g, `"webhookId":"${B}"`));
      const r = validateDefinition(filled);
      expect(r.ok, `${t.key}: ${!r.ok ? r.errors.join(", ") : ""}`).toBe(true);
    }
    expect(validateDefinition(WORKFLOW_TEMPLATES.find(t => t.key === "push_results_webhook")!.definition).ok).toBe(false); // blank webhook must be chosen
  });
});

describe("trigger matching", () => {
  it("filters conversation.completed by agent, campaign, channel, status, outcome and extracted fields", () => {
    const t = def({ trigger: { type: "conversation.completed", agentIds: [A], statuses: ["completed"], outcomes: ["promised to pay"], fields: [{ field: "extracted.will_pay", op: "eq", value: "yes" }] } }).trigger;
    expect(matchTrigger(t, { type: "conversation.completed", context: ctx() })).toBe(true);
    expect(matchTrigger(t, { type: "conversation.completed", context: ctx({ agentId: B }) })).toBe(false);
    expect(matchTrigger(t, { type: "conversation.completed", context: ctx({ status: "no_answer" }) })).toBe(false);
    expect(matchTrigger(t, { type: "conversation.completed", context: ctx({ extracted: { will_pay: "no" } }) })).toBe(false);
    expect(matchTrigger(t, { type: "conversation.completed", context: ctx({ extracted: {} }) })).toBe(false);
    expect(matchTrigger(t, { type: "campaign.completed", context: ctx() })).toBe(false);
    const wa = def({ trigger: { type: "conversation.completed", channels: ["whatsapp"] } }).trigger;
    expect(matchTrigger(wa, { type: "conversation.completed", context: ctx() })).toBe(false);
    expect(matchTrigger(wa, { type: "conversation.completed", context: ctx({ channel: "whatsapp" }) })).toBe(true);
  });
  it("matches campaign, contact-list and review triggers", () => {
    const camp = def({ trigger: { type: "campaign.completed", campaignIds: [B] }, steps: [{ id: "e", type: "email", to: "admins", subject: "s", message: "m" }] }).trigger;
    expect(matchTrigger(camp, { type: "campaign.completed", context: { eventType: "campaign.completed", campaignId: B } })).toBe(true);
    expect(matchTrigger(camp, { type: "campaign.completed", context: { eventType: "campaign.completed", campaignId: A } })).toBe(false);
    const list = def({ trigger: { type: "contact.added", listIds: [L] } }).trigger;
    expect(matchTrigger(list, { type: "contact.added", context: ctx() })).toBe(true);
    expect(matchTrigger(list, { type: "contact.added", context: ctx({ contact: { list_id: A } }) })).toBe(false);
    const rev = def({ trigger: { type: "gbp.review.received", maxRating: 2 }, steps: [{ id: "e", type: "email", to: "admins", subject: "s", message: "m" }] }).trigger;
    expect(matchTrigger(rev, { type: "gbp.review.received", context: { eventType: "gbp.review.received", review: { rating: 1 } } })).toBe(true);
    expect(matchTrigger(rev, { type: "gbp.review.received", context: { eventType: "gbp.review.received", review: { rating: 5 } } })).toBe(false);
  });
  it("builds stable dedupe keys", () => {
    expect(dedupeKey("conversation.completed", "abc")).toBe("conversation.completed:abc");
    expect(scheduleDedupeKey(new Date("2026-12-04T03:30:00Z"))).toBe("schedule:2026-12-04T03:30:00.000Z");
  });
});

describe("condition evaluation", () => {
  it("compares yes/no, numbers with commas, dates, tags and emptiness", () => {
    expect(compare("Yes", "eq", "yes")).toBe(true);
    expect(compare(true, "eq", "yes")).toBe(true);
    expect(compare("haan", "eq", true)).toBe(true);
    expect(compare("5,000", "gte", 5000)).toBe(true);
    expect(compare("₹4,999", "gte", "5000")).toBe(false);
    expect(compare("2026-12-10", "lt", "2026-12-11")).toBe(true);
    expect(compare(["fees", "grade 5"], "contains", "Fees")).toBe(true);
    expect(compare(["fees"], "not_contains", "vip")).toBe(true);
    expect(compare(undefined, "eq", "")).toBe(false);
    expect(compare(undefined, "neq", "yes")).toBe(true);
    expect(compare(undefined, "gt", 1)).toBe(false);
    expect(compare("abc", "gt", 1)).toBe(false);
    expect(compare("", "is_empty")).toBe(true);
    expect(compare({}, "is_empty")).toBe(true);
    expect(compare("Busy", "in", ["busy", "no_answer"])).toBe(true);
    expect(compare("Asked for callback", "contains", "callback")).toBe(true);
  });
  it("evaluates all/any groups against the context", () => {
    const rules = [{ field: "extracted.will_pay", op: "eq" as const, value: "yes" }, { field: "contact.no_answer_count", op: "gte" as const, value: 5 }];
    expect(evalRules(ctx(), rules, "all")).toBe(false);
    expect(evalRules(ctx(), rules, "any")).toBe(true);
    expect(evalRules(ctx(), [], "all")).toBe(true);
    expect(evalRules(ctx(), [{ field: "contact.custom.fee_due", op: "eq", value: 5000 }])).toBe(true);
  });
  it("renders placeholders and blanks unknown ones", () => {
    expect(renderTemplate("Hi {{contact.name}}, due {{ extracted.amount }} {{extracted.nope}}{{contact.tags}}", ctx())).toBe("Hi Ravi, due 5,000 fees, grade 5");
  });
});

describe("waits and schedules in IST", () => {
  const now = new Date("2026-12-04T17:00:00Z"); // Fri 22:30 IST
  it("waits for a duration", () => {
    expect(waitUntil({ mode: "for", amount: 90, unit: "minutes" }, now).toISOString()).toBe("2026-12-04T18:30:00.000Z");
    expect(waitUntil({ mode: "for", amount: 2, unit: "days" }, now).toISOString()).toBe("2026-12-06T17:00:00.000Z");
  });
  it("'next day at 09:00' uses the IST date, even late at night or just after midnight IST", () => {
    expect(waitUntil({ mode: "next_day_at", time: "09:00" }, now).toISOString()).toBe("2026-12-05T03:30:00.000Z"); // Sat 09:00 IST
    const afterMidnightIst = new Date("2026-12-04T19:00:00Z"); // Sat 00:30 IST (still Friday in UTC)
    expect(waitUntil({ mode: "next_day_at", time: "09:00" }, afterMidnightIst).toISOString()).toBe("2026-12-06T03:30:00.000Z"); // Sun 09:00 IST
  });
  it("'at next 09:00' is today when still ahead, else tomorrow", () => {
    const morning = new Date("2026-12-04T01:00:00Z"); // 06:30 IST
    expect(waitUntil({ mode: "at_next", time: "09:00" }, morning).toISOString()).toBe("2026-12-04T03:30:00.000Z");
    expect(waitUntil({ mode: "at_next", time: "09:00" }, now).toISOString()).toBe("2026-12-05T03:30:00.000Z");
  });
  it("finds the latest daily / weekly slot", () => {
    const daily = def({ trigger: { type: "schedule", frequency: "daily", time: "09:00" }, steps: [{ id: "e", type: "email", to: "admins", subject: "s", message: "m" }] }).trigger;
    expect(latestScheduleSlot(daily, now)!.toISOString()).toBe("2026-12-04T03:30:00.000Z");
    expect(latestScheduleSlot(daily, new Date("2026-12-04T03:00:00Z"))!.toISOString()).toBe("2026-12-03T03:30:00.000Z"); // 08:30 IST -> yesterday's slot
    const weekly = def({ trigger: { type: "schedule", frequency: "weekly", time: "10:00", days: [1] }, steps: [{ id: "e", type: "email", to: "admins", subject: "s", message: "m" }] }).trigger;
    expect(latestScheduleSlot(weekly, now)!.toISOString()).toBe("2026-11-30T04:30:00.000Z"); // Monday 30 Nov 10:00 IST
    expect(latestScheduleSlot(def().trigger, now)).toBeNull();
  });
  it("istAt crosses month boundaries", () => {
    expect(istAt(new Date("2026-12-31T18:00:00Z"), "09:00", 0).toISOString()).toBe("2026-12-31T03:30:00.000Z"); // 23:30 IST Dec 31
    expect(istAt(new Date("2026-12-31T19:00:00Z"), "09:00", 0).toISOString()).toBe("2027-01-01T03:30:00.000Z"); // 00:30 IST Jan 1
  });
});

describe("calling window for call steps", () => {
  it("allows a call now between 9 am and 9 pm IST", () => {
    const noon = new Date("2026-12-04T06:30:00Z");
    expect(nextCallingWindowStart(noon).getTime()).toBe(noon.getTime());
  });
  it("defers to 9 am IST before the window and to the next morning after it", () => {
    expect(nextCallingWindowStart(new Date("2026-12-04T01:00:00Z")).toISOString()).toBe("2026-12-04T03:30:00.000Z"); // 06:30 -> 09:00 same day
    expect(nextCallingWindowStart(new Date("2026-12-04T15:30:00Z")).toISOString()).toBe("2026-12-05T03:30:00.000Z"); // 21:00 exactly is closed
    expect(nextCallingWindowStart(new Date("2026-12-04T15:29:00Z")).toISOString()).toBe("2026-12-04T15:29:00.000Z"); // 20:59 still open
  });
  it("dry run shows a late-night call moving to the morning", () => {
    const d = def({ steps: [{ id: "c", type: "call", agentId: A }] });
    const r = dryRun(d, ctx(), new Date("2026-12-04T17:00:00Z"), { agents: { [A]: "Fees agent" } });
    expect(r.matched).toBe(true);
    expect(r.steps[0]!.sentence).toContain("Fees agent");
    expect(r.steps[0]!.detail).toContain("calling window");
    expect(r.steps[0]!.at).toContain("09:00");
  });
});

describe("run cursor, retries", () => {
  const steps: Step[] = def({ trigger: { type: "manual" }, steps: [
    { id: "w", type: "wait", mode: "for", amount: 1, unit: "hours" },
    { id: "b", type: "branch", rules: [{ field: "extracted.will_pay", op: "eq", value: "yes" }], then: [{ id: "t1", type: "tag", action: "add", tag: "yes" }], else: [{ id: "e1", type: "tag", action: "add", tag: "no" }] },
    { id: "last", type: "tag", action: "add", tag: "end" },
  ] }).steps;
  it("walks steps, stops at an undecided branch and follows the chosen arm", () => {
    const s = emptyState();
    expect(nextStep(steps, s)!.id).toBe("w");
    s.done.push("w");
    expect(nextStep(steps, s)!.id).toBe("b");
    expect(linearize(steps, s.choices).map(x => x.id)).toEqual(["w", "b"]);
    s.done.push("b"); s.choices.b = "else";
    expect(nextStep(steps, s)!.id).toBe("e1");
    s.done.push("e1");
    expect(nextStep(steps, s)!.id).toBe("last");
    s.done.push("last");
    expect(nextStep(steps, s)).toBeNull();
  });
  it("is idempotent: a finished step is never offered again", () => {
    const s = { ...emptyState(), done: ["w", "b"], choices: { b: "then" as const } };
    const first = nextStep(steps, s)!.id, again = nextStep(steps, s)!.id;
    expect(first).toBe("t1"); expect(again).toBe("t1");
    s.done.push("t1");
    expect(nextStep(steps, s)!.id).toBe("last");
  });
  it("backs off 1, 5, 15, 60 minutes then gives up", () => {
    const now = new Date("2026-12-04T06:00:00Z");
    const mins = [1, 2, 3, 4].map(n => (retryAt(n, now)!.getTime() - now.getTime()) / 60000);
    expect(mins).toEqual([1, 5, 15, 60]);
    expect(MAX_STEP_ATTEMPTS).toBe(5);
    expect(retryAt(5, now)).toBeNull();
  });
});

describe("dry run and WhatsApp sender", () => {
  it("explains why a sample does not start the workflow", () => {
    const d = def({ trigger: { type: "conversation.completed", statuses: ["no_answer"] } });
    expect(dryRun(d, ctx(), new Date()).matched).toBe(false);
    const c = def({ conditions: { rules: [{ field: "contact.tags", op: "contains", value: "vip" }] } });
    expect(dryRun(c, ctx(), new Date()).reason).toMatch(/conditions/);
  });
  it("walks the promise-to-pay template", () => {
    const d = validateDefinition(WORKFLOW_TEMPLATES[0]!.definition);
    expect(d.ok).toBe(true); if (!d.ok) return;
    const r = dryRun(d.definition, ctx(), new Date("2026-12-04T10:00:00Z"));
    expect(r.steps.map(s => s.result)).toEqual(["would run", "would run", "would run"]);
    expect(r.steps[1]!.at).toContain("09:00");
    expect(r.steps[1]!.detail).toContain('1 = "Ravi"');
    expect(describeDefinition(d.definition)[0]).toMatch(/When a call or chat ends/);
  });
  it("uses the channel package's sendWhatsAppTemplate only when it exists", async () => {
    expect(resolveWhatsAppSender({}).kind).toBe("mock");
    const calls: unknown[] = [];
    const live = resolveWhatsAppSender({ sendWhatsAppTemplate: async (m: unknown) => { calls.push(m); return { id: "wamid.1" }; } });
    expect(live.kind).toBe("live");
    expect(await live.send({ tenantId: "t", to: "+919876543210", templateName: "x", language: "en", variables: {} })).toEqual({ status: "sent", messageId: "wamid.1" });
    expect(calls).toHaveLength(1);
    expect(resolveWhatsAppSender({ sendWhatsAppTemplate: async () => ({}) }, { WORKFLOWS_WHATSAPP: "mock" }).kind).toBe("mock");
    const mock = new RecordingWhatsAppSender();
    expect((await mock.send({ tenantId: "t", to: "+91", templateName: "x", language: "en", variables: {} })).status).toBe("recorded");
    expect(mock.sent).toHaveLength(1);
  });
});
