import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["test/**/*.test.ts"],
    env: { DATABASE_URL: process.env.AGENTS_TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/botbricks_agents_test" },
    globalSetup: ["../../packages/dashboards/test/global-setup.ts", "test/campaigns/global-setup.ts", "test/runtime/global-setup.ts", "test/shell/global-setup.ts"],
    fileParallelism: false, testTimeout: 30_000, hookTimeout: 120_000,
  },
});
