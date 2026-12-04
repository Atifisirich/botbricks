import { Pool } from "pg";
/** Shared server-side Postgres pool (service role; always scope queries by tenant_id). */
const g = globalThis as unknown as { __bbPool?: Pool };
export const pool = g.__bbPool ?? (g.__bbPool = new Pool({ connectionString: process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/botbricks", ...(process.env.BOTBRICKS_DB_SCHEMA ? { options: `-c search_path=${process.env.BOTBRICKS_DB_SCHEMA},public` } : {}) }));
export const query = <T = Record<string, any>>(text: string, params: unknown[] = []) => pool.query(text, params).then(r => r.rows as T[]);
