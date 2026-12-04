import { verifyChallenge, verifySignature, parseWebhook, whatsappPlatformEnv } from "@botbricks/channels";
import { processWhatsAppEvents } from "@botbricks/jobs";
import { pool } from "@/lib/db";
import { headerMap, json } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Meta WhatsApp Cloud API webhook (one URL for every tenant; routed by metadata.phone_number_id).
 * GET  = verification handshake (hub.verify_token must equal WHATSAPP_VERIFY_TOKEN; we echo hub.challenge).
 * POST = signed events (X-Hub-Signature-256 = HMAC-SHA256(WHATSAPP_APP_SECRET, raw body)). Unknown numbers / duplicates are acknowledged
 *        with 200; a processing error returns 500 so Meta retries (inbound messages are deduplicated by message id).
 */
export async function GET(req: Request) {
  const env = whatsappPlatformEnv();
  if (!env.verifyToken) return new Response("WhatsApp webhook is not configured.", { status: 503 });
  const challenge = verifyChallenge(env.verifyToken, new URL(req.url).searchParams);
  return challenge ? new Response(challenge, { status: 200, headers: { "content-type": "text/plain" } }) : new Response("forbidden", { status: 403 });
}

export async function POST(req: Request) {
  const env = whatsappPlatformEnv();
  if (!env.appSecret) return json({ error: "WhatsApp webhook is not configured." }, 503);
  const raw = await req.text();
  if (raw.length > 1_000_000) return json({ error: "payload too large" }, 413);
  if (!verifySignature(env.appSecret, headerMap(req), raw)) return json({ error: "invalid signature" }, 401);
  let events;
  try { events = parseWebhook(raw); } catch { return json({ error: "bad payload" }, 400); }
  if (!events.length) return json({ ok: true, ignored: true });
  try {
    const r = await processWhatsAppEvents(pool, events, { env, log: o => console.log(JSON.stringify(o)) });
    return json({ ok: true, ...r });
  } catch (e) {
    console.error("whatsapp webhook failed", e);
    return json({ error: "processing failed" }, 500);
  }
}
