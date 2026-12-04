/** Shared helpers for operational scripts (seed, purge). Reads the same env as the app. */
import pg from "pg";

export const SCHEMA_RE = /^[a-z_][a-z0-9_]{0,62}$/;

export function connectionInfo(env: NodeJS.ProcessEnv = process.env) {
  const url = env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/botbricks";
  const u = new URL(url);
  const schema = env.BOTBRICKS_DB_SCHEMA || "";
  if (schema && !SCHEMA_RE.test(schema)) throw new Error(`BOTBRICKS_DB_SCHEMA "${schema}" is not a plain identifier`);
  if (schema === "public") throw new Error("Refusing BOTBRICKS_DB_SCHEMA=public: BotBricks never installs into public (leave it empty for a dedicated database).");
  const local = ["localhost", "127.0.0.1", "::1", ""].includes(u.hostname);
  return { url, host: u.hostname, database: u.pathname.replace(/^\//, ""), schema, local };
}

/** Pool whose connections use BOTBRICKS_DB_SCHEMA as search_path (same rule as apps/web/src/lib/db.ts). */
export function makePool(env: NodeJS.ProcessEnv = process.env) {
  const info = connectionInfo(env);
  const pool = new pg.Pool({ connectionString: info.url, max: 2, ...(info.schema ? { options: `-c search_path=${info.schema},public` } : {}) });
  return { pool, info };
}

/** Non-local databases need an explicit opt-in so a stray DATABASE_URL cannot be written to by accident. */
export function requireConfirmation(info: ReturnType<typeof connectionInfo>, flag: string, what: string) {
  console.log(`Target: ${info.host || "(socket)"} / ${info.database} / schema ${info.schema || "(default search_path)"}`);
  if (!info.local && process.env[flag] !== "1") {
    throw new Error(`${what} targets a non-local database (${info.host}). Re-run with ${flag}=1 to confirm.`);
  }
}
