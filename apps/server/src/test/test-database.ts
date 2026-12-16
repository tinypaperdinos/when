import path from "node:path";

export const TEST_DATABASE_PATH = path.resolve(__dirname, "../../prisma/test.db");

// Absolute, so neither the Prisma CLI nor resolveDatasourceUrl re-anchors it.
export const TEST_DATABASE_URL = `file:${TEST_DATABASE_PATH}`;

// Guards every destructive test step against the developer's real database.
export function assertTestDatabaseUrl(url: string | undefined): asserts url is string {
  if (url !== TEST_DATABASE_URL) {
    throw new Error(
      `Refusing to run: DATABASE_URL is not the test database: ${url ?? "(unset)"} (expected ${TEST_DATABASE_URL})`,
    );
  }
}
