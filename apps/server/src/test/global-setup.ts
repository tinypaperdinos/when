import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { TestProject } from "vitest/node";
import { createTestDatabaseUrl, removeTestDatabase, testDatabasePath } from "./test-database";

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

export default function setup(project: TestProject) {
  const url = createTestDatabaseUrl();
  const dbPath = testDatabasePath(url);

  removeTestDatabase(url);
  // Workers inherit this env; the setup file checks it against the provided value.
  process.env.DATABASE_URL = url;

  try {
    // `migrate deploy` (not `reset`) never drops data, and the explicit env overrides
    // anything Prisma would otherwise load from apps/server/.env.
    execFileSync(
      process.execPath,
      [resolvePrismaCli(), "migrate", "deploy", "--schema", SCHEMA_PATH],
      {
        cwd: SERVER_DIR,
        env: { ...process.env, DATABASE_URL: url, CHECKPOINT_DISABLE: "1" },
        stdio: "inherit",
      },
    );

    if (!fs.existsSync(dbPath)) {
      throw new Error(`prisma migrate deploy did not create ${dbPath}`);
    }
  } catch (error) {
    removeTestDatabase(url);
    throw error;
  }

  project.provide("testDatabaseUrl", url);

  return () => removeTestDatabase(url);
}
