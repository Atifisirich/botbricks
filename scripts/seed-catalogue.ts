/**
 * Loads supabase/seed.sql (products, packs, categories, templates, provider configs) into the database named by
 * DATABASE_URL, inside BOTBRICKS_DB_SCHEMA when set. The file is idempotent (ON CONFLICT / WHERE NOT EXISTS), so this is
 * safe to re-run in production: existing rows, including ones a super admin edited, are never overwritten.
 *
 *   pnpm seed:catalogue                       # local DB
 *   DATABASE_URL=... BOTBRICKS_DB_SCHEMA=botbricks CONFIRM_SEED_CATALOGUE=1 pnpm seed:catalogue
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { makePool, requireConfirmation } from "./_db";

const sqlPath = fileURLToPath(new URL("../supabase/seed.sql", import.meta.url));

export async function seedCatalogue(pool: import("pg").Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(readFileSync(sqlPath, "utf8"));
    await client.query("commit");
  } catch (e) { await client.query("rollback").catch(() => {}); throw e; } finally { client.release(); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { pool, info } = makePool();
  try {
    requireConfirmation(info, "CONFIRM_SEED_CATALOGUE", "seed:catalogue");
    await seedCatalogue(pool);
    const r = await pool.query("select (select count(*) from products) p, (select count(*) from packs) k, (select count(*) from templates) t, (select count(*) from business_categories) c");
    console.log("Catalogue loaded:", r.rows[0]);
  } finally { await pool.end(); }
}
