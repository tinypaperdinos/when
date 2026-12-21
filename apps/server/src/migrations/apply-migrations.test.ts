import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyMigrations } from "./apply-migrations";

const SERVER_DIR = path.resolve(__dirname, "../..");
const REAL_MIGRATIONS = path.join(SERVER_DIR, "prisma/migrations");

let workDir: string;
let dbPath: string;

function writeMigration(dir: string, name: string, sql: string) {
  fs.mkdirSync(path.join(dir, name), { recursive: true });
  fs.writeFileSync(path.join(dir, name, "migration.sql"), sql);
}

function query<T>(sql: string): T[] {
  const db = new DatabaseSync(dbPath);
  try {
    return db.prepare(sql).all() as unknown as T[];
  } finally {
    db.close();
  }
}

beforeEach(() => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), "when-migrate-"));
  dbPath = path.join(workDir, "when.db");
});

afterEach(() => {
  fs.rmSync(workDir, { recursive: true, force: true });
});

describe("applyMigrations", () => {
  it("creates the schema on a fresh database and records each migration", () => {
    const result = applyMigrations(dbPath, REAL_MIGRATIONS);

    expect(result.applied).toEqual(["20261217204057_init"]);
    expect(result.backupPath).toBeUndefined();
    expect(query<{ name: string }>(`SELECT name FROM sqlite_master WHERE name = 'Note'`)).toHaveLength(1);
    const [row] = query<{ finished_at: number; applied_steps_count: number }>(
      `SELECT finished_at, applied_steps_count FROM _prisma_migrations`,
    );
    expect(row.finished_at).toEqual(expect.any(Number));
    expect(row.applied_steps_count).toBe(1);
  });

  it("does nothing when every migration is already applied", () => {
    applyMigrations(dbPath, REAL_MIGRATIONS);
    const second = applyMigrations(dbPath, REAL_MIGRATIONS);

    expect(second).toEqual({ applied: [] });
    expect(query(`SELECT * FROM _prisma_migrations`)).toHaveLength(1);
  });

  it("applies only new migrations, after backing up the existing database", () => {
    const migrations = path.join(workDir, "migrations");
    writeMigration(migrations, "001_a", `CREATE TABLE a (x TEXT); INSERT INTO a VALUES ('kept');`);
    applyMigrations(dbPath, migrations);
    writeMigration(migrations, "002_b", `CREATE TABLE b (y TEXT); CREATE TABLE c (z TEXT);`);

    const result = applyMigrations(dbPath, migrations);

    expect(result.applied).toEqual(["002_b"]);
    expect(query(`SELECT name FROM sqlite_master WHERE name IN ('b', 'c')`)).toHaveLength(2);
    expect(result.backupPath).toBeDefined();
    const backup = new DatabaseSync(result.backupPath!);
    try {
      expect(backup.prepare(`SELECT x FROM a`).all()).toEqual([{ x: "kept" }]);
      expect(backup.prepare(`SELECT name FROM sqlite_master WHERE name = 'b'`).all()).toEqual([]);
    } finally {
      backup.close();
    }
  });

  it("records a failed migration and refuses to start over it", () => {
    const migrations = path.join(workDir, "migrations");
    writeMigration(migrations, "001_bad", `CREATE TABLE a (x TEXT); NOT VALID SQL;`);

    expect(() => applyMigrations(dbPath, migrations)).toThrow(/001_bad failed/);
    const [row] = query<{ finished_at: number | null; logs: string }>(
      `SELECT finished_at, logs FROM _prisma_migrations`,
    );
    expect(row.finished_at).toBeNull();
    expect(row.logs).toContain("syntax error");

    expect(() => applyMigrations(dbPath, migrations)).toThrow(/failed earlier/);
  });

  it("records migrations exactly as `prisma migrate deploy` does", () => {
    applyMigrations(dbPath, REAL_MIGRATIONS);
    const prismaDbPath = path.join(workDir, "prisma.db");
    const prisma = (...args: string[]) =>
      execFileSync(
        process.execPath,
        [prismaCli(), ...args, "--schema", path.join(SERVER_DIR, "prisma/schema.prisma")],
        {
          cwd: SERVER_DIR,
          env: { ...process.env, DATABASE_URL: `file:${prismaDbPath}`, CHECKPOINT_DISABLE: "1" },
          encoding: "utf8",
        },
      );
    prisma("migrate", "deploy");

    const rowsOf = (file: string) => {
      const db = new DatabaseSync(file);
      try {
        return db
          .prepare(`SELECT migration_name, checksum, applied_steps_count FROM _prisma_migrations ORDER BY migration_name`)
          .all();
      } finally {
        db.close();
      }
    };
    expect(rowsOf(dbPath)).toEqual(rowsOf(prismaDbPath));
    const schemaOf = (file: string) => {
      const db = new DatabaseSync(file);
      try {
        return db
          .prepare(`SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE '_prisma%' ORDER BY name`)
          .all();
      } finally {
        db.close();
      }
    };
    expect(schemaOf(dbPath)).toEqual(schemaOf(prismaDbPath));
  });
});

function prismaCli(): string {
  return path.join(path.dirname(require.resolve("prisma/package.json")), "build/index.js");
}
