import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

declare module "vitest" {
  export interface ProvidedContext {
    testDatabaseUrl: string;
  }
}

export const TEST_DATABASE_DIR = path.resolve(__dirname, "../../prisma");

const TEST_DATABASE_NAME = /^test-\d+-[0-9a-f]{8}\.db$/;
const FILE_URL_PREFIX = "file:";

function refuse(url: string | undefined, detail: string): never {
  throw new Error(
    `Refusing to run: DATABASE_URL is not the test database: ${url ?? "(unset)"} (${detail})`,
  );
}

// One file per vitest process, so concurrent runs never share or reset each other's DB.
// The random suffix covers pid collisions across pid namespaces and pid reuse.
// Absolute, so neither the Prisma CLI nor resolveDatasourceUrl re-anchors it.
export function createTestDatabaseUrl(): string {
  const name = `test-${process.pid}-${randomBytes(4).toString("hex")}.db`;
  return `${FILE_URL_PREFIX}${path.join(TEST_DATABASE_DIR, name)}`;
}

// Guards every destructive test step against the developer's real database.
export function assertIsTestDatabaseUrl(url: string | undefined): asserts url is string {
  if (url === undefined || !url.startsWith(FILE_URL_PREFIX)) {
    refuse(url, "expected a file: URL");
  }
  const dbPath = url.slice(FILE_URL_PREFIX.length);
  const name = path.basename(dbPath);
  // Exact-form comparison: rejects relative paths, other directories, subdirectories,
  // non-normalized segments (`//`, `/./`, `..`), and a trailing separator.
  if (dbPath !== path.join(TEST_DATABASE_DIR, name) || !TEST_DATABASE_NAME.test(name)) {
    refuse(url, `expected ${TEST_DATABASE_DIR}${path.sep}test-<pid>-<hex>.db`);
  }
}

// `expected` is what this run's global setup produced; a structurally valid URL from
// another concurrent run is rejected too.
export function assertTestDatabaseUrl(
  actual: string | undefined,
  expected: string | undefined,
): asserts actual is string {
  assertIsTestDatabaseUrl(expected);
  if (actual !== expected) {
    refuse(actual, `expected ${expected}`);
  }
}

export function testDatabasePath(url: string): string {
  assertIsTestDatabaseUrl(url);
  return url.slice(FILE_URL_PREFIX.length);
}

export function removeTestDatabase(url: string): void {
  const dbPath = testDatabasePath(url);
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    fs.rmSync(`${dbPath}${suffix}`, { force: true });
  }
}
