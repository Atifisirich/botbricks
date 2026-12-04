import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["test/**/*.test.ts"],
    env: { DATABASE_URL: process.env.AGENTS_TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/botbricks_agents_test" },
    fileParallelism: false, testTimeout: 20000,
  },
});
