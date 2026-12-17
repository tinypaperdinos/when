import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    exclude: ["**/node_modules/**", "**/dist/**"],
    // No DATABASE_URL here: config env would override the per-run URL global setup sets.
    // TZ pinned so tests that compare a requested zone against the server-zone fallback
    // discriminate on any host; zone-specific tests override it per file.
    env: { CHECKPOINT_DISABLE: "1", TZ: "UTC" },
    globalSetup: ["./src/test/global-setup.ts"],
    setupFiles: ["./src/test/assert-test-database.ts"],
    // DB-backed test files share this run's one SQLite file.
    fileParallelism: false,
  },
});
