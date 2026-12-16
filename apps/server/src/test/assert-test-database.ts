import { inject } from "vitest";
import { assertTestDatabaseUrl } from "./test-database";

assertTestDatabaseUrl(process.env.DATABASE_URL, inject("testDatabaseUrl"));
