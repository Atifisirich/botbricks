import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Build the schema once for all test files. The database name is fixed so parallel feature slices never collide. */
export default function setup() {
  const root = fileURLToPath(new URL("../../../../", import.meta.url));
  execSync("bash scripts/db-reset.sh botbricks_campaigns_test", { cwd: root, env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? "postgres" }, stdio: "pipe" });
}
