import { handleInboundCall, parseSarvamInbound } from "@botbricks/jobs";
import { pool } from "@/lib/db";
import { inboundTokenValid, json, webhookSecret } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Inbound call webhook: called number (phone_numbers.e164) -> agent. Creates the inbound conversation once and processes the result when the
 * event carries it. Configure the URL as /api/webhooks/voice/sarvam/inbound?s=<inboundToken(WEBHOOK_SIGNING_SECRET)> (see docs/runtime.md).
 */
export async function POST(req: Request) {
  const secret = webhookSecret();
  if (!secret) return json({ error: "Webhook signing is not configured." }, 503);
  if (!inboundTokenValid(secret, new URL(req.url).searchParams.get("s") ?? "")) return json({ error: "invalid token" }, 401);
  const raw = await req.text();
  let call;
  try { call = parseSarvamInbound(raw); } catch { return json({ error: "bad payload" }, 400); }
  try {
    const r = await handleInboundCall(pool, call);
    return json({ ok: true, status: r.status, conversation_id: r.conversationId ?? null });
  } catch (e) { console.error("inbound webhook failed", e); return json({ error: "processing failed" }, 500); }
}
