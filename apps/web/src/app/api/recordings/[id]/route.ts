import { resolveRecordingUrl } from "@botbricks/jobs";
import { pool } from "@/lib/db";
import { getSession } from "@/lib/session";
import { isUuid } from "@/lib/campaigns/common";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Recording playback for signed-in users: GET /api/recordings/<conversationId> redirects to a short-lived signed Supabase Storage URL when
 * the stored path is an object path (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY set), or to the http(s) URL as-is for provider-hosted audio.
 * Tenant comes from the session; a conversation of another tenant is a 404.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let session; try { session = await getSession(); } catch { return Response.json({ error: "Sign in required." }, { status: 401 }); }
  if (!isUuid(id)) return Response.json({ error: "Not found." }, { status: 404 });
  const row = (await pool.query("select recording_path from conversations where id=$1 and tenant_id=$2", [id, session.tenantId])).rows[0];
  if (!row?.recording_path) return Response.json({ error: "No recording for this call." }, { status: 404 });
  const url = await resolveRecordingUrl(row.recording_path, undefined, 300);
  if (!url) return Response.json({ error: "The recording is not available." }, { status: 404 });
  return new Response(null, { status: 302, headers: { location: url, "cache-control": "private, no-store", "referrer-policy": "no-referrer" } });
}
