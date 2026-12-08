import { after } from "next/server";
import { PlivoPipelineProvider, type VoiceResultEnvelope } from "@botbricks/channels";
import { ingestVoiceEvent } from "@botbricks/jobs";
import { pool } from "@/lib/db";
import { headerMap, json, webhookSecret } from "@/lib/runtime";
import { dialNow } from "@/lib/campaigns/dial";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Own voice-server result envelope (apps/voice-server), signed with WEBHOOK_SIGNING_SECRET over the RAW body (timestamp + HMAC-SHA256). */
export async function POST(req: Request) {
  const secret = webhookSecret();
  if (!secret) return json({ error: "Webhook signing is not configured." }, 503);
  const raw = await req.text();
  const provider = new PlivoPipelineProvider({ voiceServerUrl: "unused", webhookSecret: secret, fromNumber: "" }, null as never);
  let events;
  try { events = await provider.handleWebhook(headerMap(req), raw); }
  catch (e) { const bad = /signature/.test((e as Error).message); return json({ error: bad ? "invalid signature" : "bad payload" }, bad ? 401 : 400); }
  try {
    const [ev] = events; if (!ev) return json({ ok: true, ignored: true });
    const env = ev.payload as VoiceResultEnvelope;
    const out = ev.type === "call.recording"
      ? await ingestVoiceEvent(pool, { conversationId: env.conversationId, provider: "plivo_pipeline", eventId: ev.providerEventId, type: "call.recording", recordingUrl: env.recordingUrl })
      : await ingestVoiceEvent(pool, { conversationId: env.conversationId, provider: "plivo_pipeline", eventId: ev.providerEventId, type: "call.ended", result: await provider.fetchResult(ev.providerRef), doNotContact: env.doNotContact });
    // A call ended: dial the campaign's next contact now, without waiting for the scheduler. A paused campaign places nothing.
    // Runs after the response; outside a Next request (unit tests) after() throws and the scheduler covers it.
    if (ev.type !== "call.recording") {
      try {
        after(async () => {
          const camp = (await pool.query("select campaign_id from conversations where id=$1", [env.conversationId])).rows[0]?.campaign_id as string | undefined;
          if (camp) await dialNow(camp);
        });
      } catch { /* no request scope */ }
    }
    return json({ ok: true, status: out.status });
  } catch (e) {
    console.error("engine webhook failed", e);
    return json({ error: "processing failed" }, 500);
  }
}
