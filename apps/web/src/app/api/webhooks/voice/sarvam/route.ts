import { SarvamAgentsProvider, webhookTokenValid } from "@botbricks/channels";
import { analyzeConversation, callReaderFromEnv, ingestVoiceEvent } from "@botbricks/jobs";
import { after } from "next/server";
import { pool } from "@/lib/db";
import { dialNow } from "@/lib/campaigns/dial";
import { headerMap, json, webhookSecret } from "@/lib/runtime";
import { isUuid } from "@/lib/campaigns/common";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Sarvam end-of-call webhook: POST ?c=<conversationId>&t=<per-call HMAC token>. Duplicates and unknown calls are acknowledged with 200. */
export async function POST(req: Request) {
  const secret = webhookSecret();
  if (!secret) return json({ error: "Webhook signing is not configured." }, 503);
  const url = new URL(req.url), c = url.searchParams.get("c") ?? "", t = url.searchParams.get("t") ?? "";
  if (!isUuid(c) || !t || !webhookTokenValid(secret, c, t)) return json({ error: "invalid token" }, 401);
  const raw = await req.text();
  try {
    // Parse-only provider instance: handleWebhook never touches the network or the Sarvam credentials.
    const provider = new SarvamAgentsProvider({ apiKey: "", orgId: "", workspaceId: "", appId: "", appVersion: 0, connectionId: "", agentNumber: "", appUrl: "", webhookSecret: secret });
    const [ev] = await provider.handleWebhook(headerMap(req), raw);
    if (!ev) return json({ ok: true, ignored: true });
    const result = await provider.fetchResult(ev.providerRef);
    const doNotContact = !!(ev.payload as Record<string, unknown> | null)?.do_not_contact;
    const out = await ingestVoiceEvent(pool, { conversationId: c, provider: "sarvam", eventId: ev.providerEventId, type: "call.ended", result, doNotContact });
    // A call ended: dial the campaign's next contact now (campaigns run without waiting for the scheduler).
    // Runs after the response; outside a Next request (unit tests) after() throws and the scheduler covers it.
    try {
      after(async () => {
        // Read the transcript into answers, outcome and summary (Sarvam sends only the transcript).
        await analyzeConversation(pool, callReaderFromEnv(), c).catch(e => console.error(JSON.stringify({ msg: "call reading failed", conversationId: c, error: (e as Error).message })));
        const camp = (await pool.query("select campaign_id from conversations where id=$1", [c])).rows[0]?.campaign_id as string | undefined;
        if (camp) await dialNow(camp);
      });
    } catch { /* no request scope */ }
    return json({ ok: true, status: out.status });
  } catch (e) {
    if (e instanceof SyntaxError || /missing attempt_id/.test((e as Error).message)) return json({ error: "bad payload" }, 400);
    console.error("sarvam webhook failed", e);
    return json({ error: "processing failed" }, 500); // non-2xx so Sarvam retries
  }
}
