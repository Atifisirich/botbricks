/**
 * Playwright smoke test (run with `pnpm e2e`; deliberately not part of `pnpm test`).
 * Resets local DB `botbricks_shell_test`, seeds the demo school, builds + starts the production server, then walks the main
 * pages asserting HTTP 200 and key text, saving screenshots (deviceScaleFactor 1) to docs/screenshots.
 * Needs local Postgres (PGPASSWORD) and a Chromium that `require("playwright")` can launch; playwright is not a repo dependency.
 */
import { execSync, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import pg from "pg";
import { seedDemo } from "../scripts/seed-demo";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DB = "botbricks_shell_test", PORT = Number(process.env.E2E_PORT ?? 3107), BASE = `http://localhost:${PORT}`;
const pw = (() => {
  const req = createRequire(import.meta.url);
  for (const p of ["playwright", "/opt/node-tools/node_modules/playwright"]) { try { return req(p); } catch { /* try next */ } }
  throw new Error("playwright is not resolvable. Install it globally or set NODE_PATH.");
})();

const PAGES: { path: string; text: string; shot?: string }[] = [
  { path: "/", text: "Welcome, Sloka Demo School", shot: "home" },
  { path: "/agents", text: "Calling Agents", shot: "agents" },
  { path: "/contacts", text: "Contacts" },
  { path: "/campaigns", text: "December fee reminder", shot: "campaigns" },
  { path: "/results", text: "Results", shot: "results" },
  { path: "/dashboards", text: "Dashboards", shot: "dashboards" },
  { path: "/billing", text: "Billing", shot: "billing" },
  { path: "/settings/integrations", text: "Integrations" },
  { path: "/products/whatsapp", text: "Notify me", shot: "product-whatsapp" },
  { path: "/products/gbp", text: "Google Business Profile" },
  { path: "/products/workflows", text: "AI Workflows" },
  { path: "/data-privacy", text: "Delete my business data", shot: "data-privacy" },
  { path: "/legal/privacy", text: "Privacy policy" },
  { path: "/legal/terms", text: "Terms of service" },
  { path: "/legal/consent", text: "Consent, recording and AI disclosure" },
  { path: "/legal/refunds", text: "Refunds and cancellation" },
  { path: "/contact", text: "Contact us" },
];

const sh = (cmd: string, env: NodeJS.ProcessEnv) => execSync(cmd, { cwd: root, env, stdio: "inherit" });

async function main() {
  const password = process.env.PGPASSWORD ?? "postgres";
  const env = { ...process.env, PGPASSWORD: password, DATABASE_URL: `postgres://postgres:${password}@localhost:5432/${DB}` };
  sh(`bash scripts/db-reset.sh ${DB}`, env);
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL });
  const { tenantId } = await seedDemo(pool); await pool.end();
  const appEnv = { ...env, DEMO_TENANT_ID: tenantId, APP_BASE_URL: BASE };
  if (!process.env.E2E_SKIP_BUILD) sh("pnpm --filter @botbricks/web build", appEnv);
  const server = spawn("pnpm", ["--filter", "@botbricks/web", "exec", "next", "start", "-p", String(PORT)], { cwd: root, env: appEnv, stdio: "inherit", detached: true });
  const stop = () => { try { process.kill(-server.pid!, "SIGTERM"); } catch { /* already gone */ } };
  process.on("exit", stop);
  try {
    for (let i = 0; ; i++) { try { if ((await fetch(BASE + "/legal/terms")).ok) break; } catch { /* not up yet */ } if (i > 60) throw new Error("server did not start"); await new Promise(r => setTimeout(r, 1000)); }
    const shots = path.join(root, "docs/screenshots"); mkdirSync(shots, { recursive: true });
    const browser = await pw.chromium.launch();
    const failures: string[] = [];
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      const errors: string[] = []; page.on("pageerror", e => errors.push(String(e)));
      for (const p of PAGES) {
        const res = await page.goto(BASE + p.path, { waitUntil: "networkidle" });
        const ok = res?.status() === 200 && (await page.locator("main").getByText(p.text, { exact: false }).first().isVisible().catch(() => false));
        console.log(`${ok ? "PASS" : "FAIL"} ${p.path} (${res?.status()})`);
        if (!ok) failures.push(p.path);
        if (p.shot) await page.screenshot({ path: path.join(shots, `${p.shot}.png`), fullPage: true });
      }
      // The shell: sidebar links + product switcher on desktop.
      await page.goto(BASE + "/");
      for (const name of ["Home", "Agents", "Contacts", "Campaigns", "Results", "Dashboards", "Billing"]) {
        if (!(await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name, exact: true }).isVisible())) failures.push(`nav:${name}`);
      }
      // Notify me flow.
      await page.goto(BASE + "/products/whatsapp");
      await page.getByRole("button", { name: /Notify me/ }).click();
      await page.waitForSelector("[data-testid=interest-registered]", { timeout: 10000 }).catch(() => failures.push("notify-me"));
      // Mobile.
      const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
      const m = await mobile.newPage();
      await m.goto(BASE + "/"); await m.getByRole("button", { name: "Open menu" }).click();
      if (!(await m.getByRole("link", { name: "Campaigns", exact: true }).isVisible())) failures.push("mobile-menu");
      await m.screenshot({ path: path.join(shots, "home-mobile-menu.png") });
      if (errors.length) { console.log("Page errors:", errors); failures.push("pageerror"); }
    } finally { await browser.close(); }
    if (failures.length) throw new Error("E2E failures: " + failures.join(", "));
    console.log("E2E smoke passed. Screenshots in docs/screenshots");
  } finally { stop(); }
}
main().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
