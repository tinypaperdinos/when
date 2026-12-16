import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    exclude: ["**/node_modules/**", "**/dist/**"],
    // No DATABASE_URL here: config env would override the per-run URL global setup sets.
    env: { CHECKPOINT_DISABLE: "1" },
    globalSetup: ["./src/test/global-setup.ts"],
    setupFiles: ["./src/test/assert-test-database.ts"],
    // DB-backed test files share this run's one SQLite file.
    fileParallelism: false,
  },
});
