import { defineConfig } from "vitest/config";
import { TEST_DATABASE_URL } from "./src/test/test-database";

export default defineConfig({
  test: {
    environment: "node",
    exclude: ["**/node_modules/**", "**/dist/**"],
    env: { DATABASE_URL: TEST_DATABASE_URL, CHECKPOINT_DISABLE: "1" },
    globalSetup: ["./src/test/global-setup.ts"],
    setupFiles: ["./src/test/assert-test-database.ts"],
    // DB-backed test files share one SQLite file.
    fileParallelism: false,
  },
});
