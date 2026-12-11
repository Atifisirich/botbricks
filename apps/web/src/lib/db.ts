import { Pool } from "pg";
/** Shared server-side Postgres pool (service role; always scope queries by tenant_id). */
const g = globalThis as unknown as { __bbPool?: Pool };
export const pool = g.__bbPool ?? (g.__bbPool = makePool());
export const query = <T = Record<string, any>>(text: string, params: unknown[] = []) => pool.query(text, params).then(r => r.rows as T[]);

/**
 * A server function sleeps between requests, and the database side quietly drops connections left idle. Handed such a dead
 * connection, a page used to wait forever ("stuck" going back from a dashboard, 11 Dec). Now idle connections are closed
 * before that happens, kept alive while open, and nothing waits without limit: getting a connection gives up after 10 s and a
 * query after 30 s, so a bad connection fails fast and the next request gets a fresh one.
 */
function makePool(): Pool {
  const p = new Pool({
    connectionString: process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/botbricks",
    ...(process.env.BOTBRICKS_DB_SCHEMA ? { options: `-c search_path=${process.env.BOTBRICKS_DB_SCHEMA},public` } : {}),
    idleTimeoutMillis: 5_000,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
    keepAlive: true,
  });
  // A connection that breaks while idle must not crash the server; the pool drops it and opens another when needed.
  p.on("error", (e) => console.error("db pool: idle connection lost", e.message));
  return p;
}
