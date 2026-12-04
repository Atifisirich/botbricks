import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Builds a private DB for the shell/compliance tests (own name, so it never collides with other slices). */
export default function setup() {
  const root = fileURLToPath(new URL("../../../../", import.meta.url));
  execSync("bash scripts/db-reset.sh botbricks_shell_unit", { cwd: root, env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? "postgres" }, stdio: "pipe" });
}
