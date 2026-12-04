import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { include: ["test/**/*.test.ts"], globalSetup: ["../../packages/dashboards/test/global-setup.ts"], testTimeout: 30_000, hookTimeout: 120_000, fileParallelism: false },
});
