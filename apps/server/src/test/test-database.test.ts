import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  TEST_DATABASE_DIR,
  assertIsTestDatabaseUrl,
  assertTestDatabaseUrl,
  createTestDatabaseUrl,
  removeTestDatabase,
  testDatabasePath,
} from "./test-database";

const REFUSAL = /Refusing to run: DATABASE_URL is not the test database/;
const inDir = (name: string) => `file:${path.join(TEST_DATABASE_DIR, name)}`;

describe("createTestDatabaseUrl", () => {
  it("returns an absolute file: URL in apps/server/prisma named after this process", () => {
    const url = createTestDatabaseUrl();
    const dbPath = url.slice("file:".length);

    expect(url.startsWith("file:")).toBe(true);
    expect(path.isAbsolute(dbPath)).toBe(true);
    expect(TEST_DATABASE_DIR.endsWith(path.join("apps", "server", "prisma"))).toBe(true);
    expect(path.dirname(dbPath)).toBe(TEST_DATABASE_DIR);
    expect(path.basename(dbPath)).toMatch(new RegExp(`^test-${process.pid}-[0-9a-f]{8}\\.db$`));
  });

  it("returns a different URL on each call", () => {
    expect(createTestDatabaseUrl()).not.toBe(createTestDatabaseUrl());
  });

  it("passes the structural guard", () => {
    expect(() => assertIsTestDatabaseUrl(createTestDatabaseUrl())).not.toThrow();
  });
});

describe("assertIsTestDatabaseUrl", () => {
  it.each([
    undefined,
    "",
    "file:./dev.db",
    inDir("dev.db"),
    inDir("test.db"),
    "file:./test-123-abcdef01.db",
    "file:/elsewhere/test-123-abcdef01.db",
    inDir(path.join("sub", "test-123-abcdef01.db")),
    `file:${TEST_DATABASE_DIR}${path.sep}test-123-abcdef01.db${path.sep}..${path.sep}dev.db`,
    `${inDir("test-123-abcdef01.db")}${path.sep}`,
    `file:${TEST_DATABASE_DIR}${path.sep}.${path.sep}test-123-abcdef01.db`,
    `file:${TEST_DATABASE_DIR}${path.sep}${path.sep}test-123-abcdef01.db`,
    inDir("test-123-abcdef01.db-journal"),
    inDir("test-123-abcdef01.dbx"),
    inDir("xtest-123-abcdef01.db"),
    inDir("test--abcdef01.db"),
    inDir("test-123-abcdef0.db"),
    inDir("test-123-ABCDEF01.db"),
    "postgresql://user:pass@localhost:5432/when",
    path.join(TEST_DATABASE_DIR, "test-123-abcdef01.db"),
  ])("refuses %j", (url) => {
    expect(() => assertIsTestDatabaseUrl(url)).toThrow(REFUSAL);
  });

  it("accepts a well-formed name in the test database directory", () => {
    expect(() => assertIsTestDatabaseUrl(inDir("test-123-abcdef01.db"))).not.toThrow();
  });
});

describe("assertTestDatabaseUrl", () => {
  it("accepts the exact URL global setup produced", () => {
    const url = createTestDatabaseUrl();
    expect(() => assertTestDatabaseUrl(url, url)).not.toThrow();
  });

  it("refuses another run's structurally valid test database", () => {
    expect(() => assertTestDatabaseUrl(createTestDatabaseUrl(), createTestDatabaseUrl())).toThrow(
      REFUSAL,
    );
  });

  it.each([undefined, "", "file:./dev.db"])("refuses actual %j", (actual) => {
    expect(() => assertTestDatabaseUrl(actual, createTestDatabaseUrl())).toThrow(REFUSAL);
  });

  it.each([
    [undefined, undefined],
    [createTestDatabaseUrl(), undefined],
    ["file:./dev.db", "file:./dev.db"],
    [inDir("test.db"), inDir("test.db")],
  ])("refuses actual %j when the expected URL %j is not a test database", (actual, expected) => {
    expect(() => assertTestDatabaseUrl(actual, expected)).toThrow(REFUSAL);
  });
});

describe("testDatabasePath", () => {
  it("returns the path of a test database URL", () => {
    expect(testDatabasePath(inDir("test-123-abcdef01.db"))).toBe(
      path.join(TEST_DATABASE_DIR, "test-123-abcdef01.db"),
    );
  });

  it("refuses a non-test URL", () => {
    expect(() => testDatabasePath("file:./dev.db")).toThrow(REFUSAL);
  });
});

describe("removeTestDatabase", () => {
  it("deletes nothing for a URL that isn't a test database", () => {
    const decoy = path.join(TEST_DATABASE_DIR, `decoy-${process.pid}.db`);
    fs.writeFileSync(decoy, "");
    try {
      expect(() => removeTestDatabase(`file:${decoy}`)).toThrow(REFUSAL);
      expect(fs.existsSync(decoy)).toBe(true);
    } finally {
      fs.rmSync(decoy, { force: true });
    }
  });

  it("deletes the database file and its SQLite siblings", () => {
    const url = createTestDatabaseUrl();
    const dbPath = testDatabasePath(url);
    const files = ["", "-journal", "-wal", "-shm"].map((suffix) => `${dbPath}${suffix}`);
    try {
      for (const file of files) fs.writeFileSync(file, "");

      removeTestDatabase(url);

      for (const file of files) expect(fs.existsSync(file)).toBe(false);
    } finally {
      for (const file of files) fs.rmSync(file, { force: true });
    }
  });

  it("doesn't throw when the files don't exist", () => {
    expect(() => removeTestDatabase(createTestDatabaseUrl())).not.toThrow();
  });
});
