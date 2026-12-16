import { defineConfig } from "vitest/config";

// The database suites each rebuild their own database; running them at the same time collides on creating roles.
export default defineConfig({ test: { fileParallelism: false } });
