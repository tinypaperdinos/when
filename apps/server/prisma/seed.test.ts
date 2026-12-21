import { execFile, type ExecFileException } from "node:child_process";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { db } from "../src/db";
import { resetNotes } from "../src/test/db";
import { assertTestDatabaseUrl } from "../src/test/test-database";

const SERVER_DIR = path.resolve(__dirname, "..");
const SEED_PATH = path.join(__dirname, "seed.ts");
// Below the test timeout, so a hung seed is killed instead of outliving the test
// while holding the shared test database.
const SEED_TIMEOUT_MS = 25_000;

type SeedRun = { exitCode: number | null; output: string };

// Quoted so vitest doesn't parse the child's stack frames as its own: source-mapping
// tsx's loader frames crashes the reporter and hides the actual failure.
function quote(output: string): string {
  return output.replace(/^/gm, "> ");
}

// Spawn failures, signals, timeouts and maxBuffer overflows may leave no exit code or
// output, so the error itself is the only clue. tsx relays the timeout's SIGTERM and
// exits 143, so `killed` (not `signal`) is what identifies a timeout.
function describeError(error: ExecFileException): string {
  const [summary] = error.message.split("\n");
  if (error.killed && typeof error.code !== "string") {
    return `${summary} (timed out after ${SEED_TIMEOUT_MS}ms)`;
  }
  return error.signal ? `${summary} (killed by ${error.signal})` : summary;
}

// Run as a child process: seed.ts runs main() and may process.exit() at import time.
// The locally installed tsx, never `npx tsx`, which may download from the network.
function runSeed(): Promise<SeedRun> {
  const env = {
    ...process.env,
    DATABASE_URL: inject("testDatabaseUrl"),
    CHECKPOINT_DISABLE: "1",
  };
  assertTestDatabaseUrl(env.DATABASE_URL, inject("testDatabaseUrl"));

  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [require.resolve("tsx/cli"), SEED_PATH],
      { cwd: SERVER_DIR, env, timeout: SEED_TIMEOUT_MS },
      (error, stdout, stderr) => {
        const exitCode = error ? (typeof error.code === "number" ? error.code : null) : 0;
        const failure = error ? `error: ${describeError(error)}\n` : "";
        resolve({ exitCode, output: quote(`${failure}stdout:\n${stdout}\nstderr:\n${stderr}`) });
      },
    );
  });
}

describe("prisma/seed.ts", () => {
  beforeEach(() => resetNotes(db));
  afterAll(() => resetNotes(db));

  it("creates notes through NoteService", { timeout: 30_000 }, async () => {
    const { exitCode, output } = await runSeed();

    expect(exitCode, output).toBe(0);
    expect(await db.note.count()).toBeGreaterThan(0);
    expect(await db.note.count({ where: { completedAt: { not: null } } })).toBeGreaterThan(0);
    const derivedLinks = (await db.notePerson.count()) + (await db.noteTopic.count());
    expect(derivedLinks).toBeGreaterThan(0);
  });
});
