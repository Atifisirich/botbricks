import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Own database so this slice never collides with other feature slices' test databases. */
export default function setup() {
  const root = fileURLToPath(new URL("../../../../", import.meta.url));
  execSync("bash scripts/db-reset.sh botbricks_runtime_test", { cwd: root, env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? "postgres" }, stdio: "pipe" });
}
