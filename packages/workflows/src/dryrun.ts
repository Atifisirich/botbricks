import type { Definition, Step } from "./definition";
import { CONTACT_STEPS } from "./definition";
import { evalGroup, evalRules, renderTemplate, type RunContext } from "./conditions";
import { matchTrigger } from "./events";
import { linearize, emptyState } from "./plan";
import { formatIst, nextCallingWindowStart, waitUntil } from "./time";
import { stepSentence, type Names } from "./describe";

export interface DryRunStep { stepId: string; depth: number; sentence: string; result: "would run" | "skipped" | "then" | "otherwise"; detail?: string; at: string }
export interface DryRunResult { matched: boolean; reason?: string; steps: DryRunStep[] }

/**
 * "Test run": walk the workflow against a sample conversation without sending, calling or changing anything.
 * Waits move a simulated clock forward, so the user sees when each step would happen (IST).
 */
export function dryRun(d: Definition, ctx: RunContext, now: Date, n: Names = {}): DryRunResult {
  if (d.trigger.type !== "manual" && d.trigger.type !== "schedule" && !matchTrigger(d.trigger, { type: d.trigger.type, context: ctx }))
    return { matched: false, reason: "This sample does not match the trigger, so the workflow would not start.", steps: [] };
  if (!evalGroup(ctx, d.conditions)) return { matched: false, reason: "The trigger matches, but the extra conditions are not met, so the workflow would not start.", steps: [] };

  const state = emptyState(); const steps: DryRunStep[] = [];
  let clock = now;
  const branchOf = new Map<string, string>();
  for (const s of d.steps) if (s.type === "branch") for (const x of [...s.then, ...s.else]) branchOf.set(x.id, s.id);
  for (let guard = 0; guard < 100; guard++) {
    const done = new Set(state.done);
    const s: Step | undefined = linearize(d.steps, state.choices).find(x => !done.has(x.id));
    if (!s) break;
    const base = { stepId: s.id, depth: branchOf.has(s.id) ? 1 : 0, sentence: stepSentence(s, n), at: formatIst(clock) };
    if (s.type === "wait") { clock = waitUntil(s, clock); steps.push({ ...base, result: "would run", detail: `continues ${formatIst(clock)}` }); }
    else if (s.type === "branch") { const ok = evalRules(ctx, s.rules, s.match); state.choices[s.id] = ok ? "then" : "else"; steps.push({ ...base, result: ok ? "then" : "otherwise" }); }
    else if (CONTACT_STEPS.includes(s.type) && !ctx.contact?.phone) steps.push({ ...base, result: "skipped", detail: "no contact in this run" });
    else if (s.type === "mark_result" && !ctx.conversationId) steps.push({ ...base, result: "skipped", detail: "no conversation in this run" });
    else if (s.type === "call") {
      const at = nextCallingWindowStart(clock), moved = at.getTime() > clock.getTime();
      clock = at;
      steps.push({ ...base, at: formatIst(clock), result: "would run", detail: `${moved ? "waits for the 9 am to 9 pm IST calling window; " : ""}skipped if the number is on a do-not-contact list` });
    } else if (s.type === "whatsapp") {
      const vars = Object.entries(s.variables).map(([k, v]) => `${k} = "${renderTemplate(v, ctx)}"`).join(", ");
      steps.push({ ...base, result: "would run", detail: `to ${ctx.contact?.phone}${vars ? `; ${vars}` : ""}` });
    } else if (s.type === "email") steps.push({ ...base, result: "would run", detail: renderTemplate(s.message, ctx).slice(0, 200) });
    else steps.push({ ...base, result: "would run" });
    state.done.push(s.id);
  }
  return { matched: true, steps };
}
