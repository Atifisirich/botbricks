/**
 * Long-running loop for hosts that DO have a persistent process (VPS/Docker). On Vercel use apps/web /api/cron/* instead:
 * both call the same idempotent ticks from @botbricks/jobs, so running both is safe.
 *
 * Env: DATABASE_URL, BOTBRICKS_DB_SCHEMA (optional), VOICE_PROVIDER=mock|sarvam (+ SARVAM_*), WORKER_TICK_SECONDS (default 15),
 *      WORKER_DAILY=1 to also run the daily job once per UTC day at/after 21:00 UTC.
 */
import pg from "pg";
import { mailerFromEnv, runDaily, runTick, voiceProviderFromEnv } from "@botbricks/jobs";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ...(process.env.BOTBRICKS_DB_SCHEMA ? { options: `-c search_path=${process.env.BOTBRICKS_DB_SCHEMA},public` } : {}) });
const log = (o: Record<string, unknown>) => console.log(JSON.stringify(o));
const every = Math.max(5, Number(process.env.WORKER_TICK_SECONDS || "15")) * 1000;
let lastDaily = "";
let stop = false;
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => { stop = true; });

while (!stop) {
  try {
    const r = await runTick(pool, voiceProviderFromEnv(), { globalLimit: Number(process.env.GLOBAL_CALL_LIMIT || "20"), settleMock: (process.env.VOICE_PROVIDER || "mock") === "mock", log });
    if (r.placed || r.staleFailed || r.campaignsCompleted || r.webhooksDelivered) log({ msg: "tick", ...r });
    const day = new Date().toISOString().slice(0, 10);
    if (process.env.WORKER_DAILY === "1" && day !== lastDaily && new Date().getUTCHours() >= 21) { lastDaily = day; log({ msg: "daily", ...(await runDaily(pool, { mailer: mailerFromEnv(), appUrl: process.env.APP_BASE_URL })) }); }
  } catch (e) { log({ level: "error", msg: "tick failed", err: (e as Error).message }); }
  await new Promise(r => setTimeout(r, every));
}
await pool.end();
