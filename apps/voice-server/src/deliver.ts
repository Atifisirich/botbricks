import { signedHeaders, EVENT_ID_HEADER, type VoiceResultEnvelope } from "@botbricks/channels";

export interface DeliverOptions {
  url: string; secret: string; fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void>;
  attempts?: number; baseDelayMs?: number; log?: (m: string, x?: unknown) => void;
}
/**
 * POSTs the signed envelope to BotBricks. Retries network errors, 5xx, 408 and 429 with exponential backoff; other 4xx are
 * final. The event id header lets the receiver dedupe (the worker processes results idempotently anyway).
 */
export async function deliverEnvelope(env: VoiceResultEnvelope, o: DeliverOptions): Promise<boolean> {
  const body = JSON.stringify(env), eventId = `${env.conversationId}:${env.type === "call.ended" ? "end" : "recording"}`;
  const f = o.fetchImpl ?? fetch, sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const attempts = o.attempts ?? 6;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await f(o.url, { method: "POST", headers: signedHeaders(o.secret, body, eventId), body }); // fresh timestamp per attempt
      if (res.ok) return true;
      if (res.status < 500 && res.status !== 408 && res.status !== 429) { o.log?.("result webhook rejected", res.status); return false; }
    } catch (e) { o.log?.("result webhook error", e instanceof Error ? e.message : e); }
    if (i < attempts - 1) await sleep((o.baseDelayMs ?? 1000) * 2 ** i);
  }
  o.log?.("result webhook gave up", env.conversationId);
  return false;
}
export { EVENT_ID_HEADER };
