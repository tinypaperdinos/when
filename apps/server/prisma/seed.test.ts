import { execFile } from "node:child_process";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { db } from "../src/db";
import { resetNotes } from "../src/test/db";
import { assertTestDatabaseUrl } from "../src/test/test-database";

const SERVER_DIR = path.resolve(__dirname, "..");
const SEED_PATH = path.join(__dirname, "seed.ts");

type SeedRun = { exitCode: number | null; output: string };

// Quoted so vitest doesn't parse the child's stack frames as its own: source-mapping
// tsx's loader frames crashes the reporter and hides the actual failure.
function quote(output: string): string {
  return output.replace(/^/gm, "> ");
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
      { cwd: SERVER_DIR, env },
      (error, stdout, stderr) => {
        const exitCode = error ? (typeof error.code === "number" ? error.code : null) : 0;
        resolve({ exitCode, output: quote(`stdout:\n${stdout}\nstderr:\n${stderr}`) });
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
