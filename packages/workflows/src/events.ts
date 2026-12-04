import type { Trigger, TriggerType } from "./definition";
import { evalRules, type RunContext } from "./conditions";

/**
 * Event that may start workflow runs. Emit it with `emitWorkflowEvent(pool, event)` from `@botbricks/jobs` (see README
 * "Workflows: emitting events"). Event types other channels emit:
 *   - conversation.completed  — any channel (voice, whatsapp) once a conversation row is final; use `emitConversationCompleted`.
 *   - gbp.review.received     — Google Business Profile: a new review (subjectId = review id).
 */
export interface WorkflowEvent {
  tenantId: string;
  type: Exclude<TriggerType, "schedule" | "manual">;
  /** Stable id of the thing that happened (conversation id, campaign id, contact id, review id). Used for the dedupe key. */
  subjectId: string;
  /** Facts used to match triggers and as the run's starting context. */
  context: RunContext;
  occurredAt?: Date;
}

/** One run per (workflow, trigger event): replays of the same event never start a second run. */
export const dedupeKey = (type: string, subjectId: string) => `${type}:${subjectId}`;
export const scheduleDedupeKey = (slot: Date) => `schedule:${slot.toISOString()}`;

const anyOf = <T>(allowed: readonly T[], v: T | null | undefined) => !allowed.length || (v !== null && v !== undefined && allowed.includes(v));
const lower = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/** Does this event satisfy the trigger's filters? (Workflow-level conditions are checked separately with evalGroup.) */
export function matchTrigger(t: Trigger, e: Pick<WorkflowEvent, "type" | "context">): boolean {
  if (t.type !== e.type) return false;
  const c = e.context;
  switch (t.type) {
    case "conversation.completed":
      return anyOf(t.agentIds, c.agentId) && anyOf(t.campaignIds, c.campaignId) && anyOf<string>(t.channels, c.channel)
        && anyOf<string>(t.statuses, c.status) && (!t.outcomes.length || t.outcomes.map(lower).includes(lower(c.outcome))) && evalRules(c, t.fields, "all");
    case "campaign.completed":
      return anyOf(t.campaignIds, c.campaignId) && anyOf(t.agentIds, c.agentId);
    case "contact.added":
      return anyOf(t.listIds, c.contact?.list_id);
    case "gbp.review.received": {
      const r = c.review?.rating;
      if (t.minRating !== undefined && (r === null || r === undefined || r < t.minRating)) return false;
      if (t.maxRating !== undefined && (r === null || r === undefined || r > t.maxRating)) return false;
      return true;
    }
    default: return false; // schedule / manual runs are started by the runner, never by an event
  }
}
