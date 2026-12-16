import path from "node:path";
import { describe, expect, it } from "vitest";
import { TEST_DATABASE_PATH, TEST_DATABASE_URL, assertTestDatabaseUrl } from "./test-database";

describe("test database guard", () => {
  it("points at apps/server/prisma/test.db", () => {
    expect(TEST_DATABASE_PATH.endsWith(path.join("apps", "server", "prisma", "test.db"))).toBe(
      true,
    );
    expect(path.isAbsolute(TEST_DATABASE_PATH)).toBe(true);
  });

  it("accepts only the exact test database URL", () => {
    expect(() => assertTestDatabaseUrl(TEST_DATABASE_URL)).not.toThrow();
  });

  it.each([
    undefined,
    "",
    "file:./dev.db",
    `file:${path.join(path.dirname(TEST_DATABASE_PATH), "dev.db")}`,
    "file:./test.db",
    "file:/elsewhere/test.db",
    "postgresql://user:pass@localhost:5432/when",
  ])("refuses %j", (url) => {
    expect(() => assertTestDatabaseUrl(url)).toThrow(
      /Refusing to run: DATABASE_URL is not the test database/,
    );
  });
});
