import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { TEST_DATABASE_PATH, TEST_DATABASE_URL, assertTestDatabaseUrl } from "./test-database";

const SERVER_DIR = path.resolve(__dirname, "../..");
const SCHEMA_PATH = path.join(SERVER_DIR, "prisma/schema.prisma");

// The locally installed CLI, never `npx prisma`, which may download from the network.
function resolvePrismaCli(): string {
  const cliPath = path.join(path.dirname(require.resolve("prisma/package.json")), "build/index.js");
  if (!fs.existsSync(cliPath)) {
    throw new Error(`Prisma CLI not found at ${cliPath}`);
  }
  return cliPath;
}

export default function setup() {
  assertTestDatabaseUrl(TEST_DATABASE_URL);
  if (path.basename(TEST_DATABASE_PATH) !== "test.db") {
    throw new Error(`Refusing to reset ${TEST_DATABASE_PATH}: not a test.db file`);
  }

  fs.rmSync(TEST_DATABASE_PATH, { force: true });
  fs.rmSync(`${TEST_DATABASE_PATH}-journal`, { force: true });

  // `migrate deploy` (not `reset`) never drops data, and the explicit env overrides
  // anything Prisma would otherwise load from apps/server/.env.
  execFileSync(
    process.execPath,
    [resolvePrismaCli(), "migrate", "deploy", "--schema", SCHEMA_PATH],
    {
      cwd: SERVER_DIR,
      env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL, CHECKPOINT_DISABLE: "1" },
      stdio: "inherit",
    },
  );

  if (!fs.existsSync(TEST_DATABASE_PATH)) {
    throw new Error(`prisma migrate deploy did not create ${TEST_DATABASE_PATH}`);
  }
}
