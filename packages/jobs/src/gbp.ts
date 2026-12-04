import type { Pool } from "pg";
import { runGbpTick, type GbpDeps, type GbpEventSink } from "@botbricks/gbp";
import { conversationEventData, enqueueWebhookEvent } from "./outbound";

/**
 * Google Business Profile events into the durable outbound webhook queue (same envelope and signing as calls), so webhooks and
 * AI Workflows can trigger on them: `gbp.review.received`, `conversation.completed` (reply published / answered / skipped), `gbp.post.published`.
 */
export function gbpEventSink(pool: Pool, now: () => Date = () => new Date()): GbpEventSink {
  return {
    reviewReceived: (tenantId, conversationId, data) => enqueueWebhookEvent(pool, tenantId, "gbp.review.received", conversationId, data, now()),
    conversationCompleted: async (tenantId, conversationId) => {
      const data = await conversationEventData(pool, tenantId, conversationId);
      return data ? enqueueWebhookEvent(pool, tenantId, "conversation.completed", conversationId, { ...data, channel: "gbp" }, now()) : 0;
    },
    postPublished: (tenantId, postId, data) => enqueueWebhookEvent(pool, tenantId, "gbp.post.published", postId, data, now()),
  };
}

/** The GBP step of the cron tick: publish due scheduled posts, then sync due listings. Never throws. */
export async function gbpTick(pool: Pool, o: { now?: Date; fetchImpl?: typeof fetch; log?: (o: Record<string, unknown>) => void; deps?: GbpDeps } = {}) {
  const clock = () => o.now ?? new Date();
  return runGbpTick(pool, { fetch: o.fetchImpl, now: clock, log: o.log, events: gbpEventSink(pool, clock), ...o.deps });
}
