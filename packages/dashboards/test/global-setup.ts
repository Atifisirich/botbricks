import { execSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import pg from "pg";
import type { TestProject } from "vitest/node";
import { DB, seed } from "./seed";

const LOCK = join(tmpdir(), "botbricks_dash_test.lock");
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Builds the real Postgres schema once per run. A mkdir lock serialises the dashboards and web test runs, which share this DB. */
export default async function setup(project: TestProject) {
  for (let i = 0; ; i++) {
    try { mkdirSync(LOCK); break; } catch { if (i > 240) { rmSync(LOCK, { recursive: true, force: true }); } await sleep(500); }
  }
  const password = process.env.PGPASSWORD ?? "postgres";
  const root = resolve(__dirname, "../../..");
  execSync(`bash scripts/db-reset.sh ${DB}`, { cwd: root, env: { ...process.env, PGPASSWORD: password }, stdio: "pipe" });
  const c = new pg.Client({ host: "localhost", user: "postgres", password, database: DB });
  await c.connect();
  try { project.provide("fixtures", await seed(c)); } finally { await c.end(); }
  return () => { rmSync(LOCK, { recursive: true, force: true }); };
}
