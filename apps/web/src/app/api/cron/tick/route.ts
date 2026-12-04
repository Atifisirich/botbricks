import { runTick, voiceProviderFromEnv } from "@botbricks/jobs";
import { pool } from "@/lib/db";
import { cronAuthorized, json } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/** Vercel Cron (every 5 min on Hobby; every minute is possible on Pro). Idempotent: safe to call concurrently or repeatedly. */
async function handle(req: Request) {
  if (!cronAuthorized(req)) return json({ error: "unauthorized" }, 401);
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
