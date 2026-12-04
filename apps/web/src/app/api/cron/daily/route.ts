import { mailerFromEnv, runDaily } from "@botbricks/jobs";
import { pool } from "@/lib/db";
import { cronAuthorized, json } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/** Vercel Cron, daily 02:30 UTC: renewal reminders, expiry, low-balance alerts, scheduled reports, retention purge. */
async function handle(req: Request) {
  if (!cronAuthorized(req)) return json({ error: "unauthorized" }, 401);
  try {
    const r = await runDaily(pool, { mailer: mailerFromEnv(), appUrl: process.env.APP_BASE_URL, log: o => console.log(JSON.stringify(o)) });
    return json({ ok: r.errors.length === 0, ...r });
  } catch (e) {
    console.error("cron daily failed", e);
    return json({ ok: false, error: (e as Error).message }, 500);
  }
}
export const GET = handle;
export const POST = handle;
