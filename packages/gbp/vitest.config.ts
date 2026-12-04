import { defineConfig } from "vitest/config";
// Pure unit tests only (mocked fetch / fake query recorder): no database needed.
export default defineConfig({ test: { include: ["test/**/*.test.ts"], testTimeout: 15_000 } });
