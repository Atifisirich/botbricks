import { runTick, voiceProviderFromEnv } from "@botbricks/jobs";
import { pool } from "@/lib/db";
import { cronAuthorized, json } from "@/lib/runtime";
import { googleSignedBy } from "@/lib/google-oidc";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Places the calls that are due: retries and the call-backs people asked for. Google Cloud Scheduler calls it every minute in
 * calling hours (signed by Google for the tick service account); Vercel Cron, with CRON_SECRET, once a day. Idempotent: safe
 * to call concurrently or repeatedly.
 */
async function handle(req: Request) {
  if (!cronAuthorized(req) && !(await googleSignedBy(req, `${new URL(req.url).origin}/api/cron/tick`))) return json({ error: "unauthorized" }, 401);
  try {
    const provider = voiceProviderFromEnv();
    const r = await runTick(pool, provider, { globalLimit: Number(process.env.GLOBAL_CALL_LIMIT || "20"), settleMock: provider.provider === "mock",
      log: o => console.log(JSON.stringify(o)) });
    return json({ ok: true, provider: provider.provider, ...r });
  } catch (e) {
    console.error("cron tick failed", e);
    return json({ ok: false, error: (e as Error).message }, 500);
  }
}
export const GET = handle;
export const POST = handle;
