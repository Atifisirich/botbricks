import type { Step } from "./definition";

/**
 * Run progress, stored in workflow_runs.state. The cursor is the set of finished step ids plus the arm each branch took,
 * so a run resumes exactly where it stopped after a wait, a retry or a crash, and replaying a finished step is impossible.
 */
export interface RunState {
  done: string[];
  choices: Record<string, "then" | "else">;
  /** Wait steps: when the wait ends (ISO). Set once, so a re-run of the tick never extends a wait. */
  waits: Record<string, string>;
  /** Failed attempts per step (reset never; a step that succeeds keeps its count for the log). */
  attempts: Record<string, number>;
  /** What each finished step produced (campaign id, delivery id, recipients...). `billable` marks metered sends. */
  outputs: Record<string, { billable?: boolean; [k: string]: unknown }>;
}
export const emptyState = (): RunState => ({ done: [], choices: {}, waits: {}, attempts: {}, outputs: {} });
export function parseState(raw: unknown): RunState {
  const s = (raw && typeof raw === "object" ? raw : {}) as Partial<RunState>;
  return { done: Array.isArray(s.done) ? s.done : [], choices: s.choices ?? {}, waits: s.waits ?? {}, attempts: s.attempts ?? {}, outputs: s.outputs ?? {} };
}

/** Steps in execution order given the branch choices made so far. An undecided branch ends the list (it must run first). */
export function linearize(steps: readonly Step[], choices: RunState["choices"]): Step[] {
  const out: Step[] = [];
  for (const s of steps) {
    out.push(s);
    if (s.type === "branch") {
      const arm = choices[s.id];
      if (!arm) return out;
      out.push(...(arm === "then" ? s.then : s.else));
    }
  }
  return out;
}

/** The next step to run, or null when the run is finished. */
export function nextStep(steps: readonly Step[], state: RunState): Step | null {
  const done = new Set(state.done);
  return linearize(steps, state.choices).find(s => !done.has(s.id)) ?? null;
}

/** Retry backoff after the n-th failed attempt of a step (1-based), in minutes: 1, 5, 15, 60. The 5th failure fails the run. */
export const STEP_BACKOFF_MINUTES = [1, 5, 15, 60] as const;
export const MAX_STEP_ATTEMPTS = STEP_BACKOFF_MINUTES.length + 1;
export function retryAt(failedAttempts: number, now: Date): Date | null {
  if (failedAttempts >= MAX_STEP_ATTEMPTS) return null;
  const mins = STEP_BACKOFF_MINUTES[Math.min(Math.max(failedAttempts, 1), STEP_BACKOFF_MINUTES.length) - 1]!;
  return new Date(now.getTime() + mins * 60000);
}

/** How a step ended. `wait` parks the run until `until`; `retry` is a temporary failure; `fail` stops the run; `skip` moves on. */
export type StepOutcome =
  | { kind: "done"; message: string; output?: Record<string, unknown>; billable?: boolean; choice?: "then" | "else" }
  | { kind: "skip"; message: string }
  | { kind: "wait"; until: Date; message: string }
  | { kind: "retry"; message: string }
  | { kind: "fail"; message: string };

/** Errors a step handler throws on purpose. Anything else thrown is treated as temporary (retry with backoff). */
export class StepError extends Error {
  constructor(public kind: "retry" | "fail" | "skip", message: string) { super(message); this.name = "StepError"; }
}
