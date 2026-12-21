import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

// Applies Prisma's migration SQL files to a SQLite database without the Prisma CLI, whose
// schema engine is a separate per-platform binary the packaged `when` CLI doesn't ship.
// Bookkeeping uses Prisma's own `_prisma_migrations` table and format (checksum = sha256
// of migration.sql, timestamps in epoch ms), so `prisma migrate status`/`deploy` agree
// with what this applied. Like `migrate deploy`, it only ever applies pending migrations.

const MIGRATIONS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
    "id"                    TEXT PRIMARY KEY NOT NULL,
    "checksum"              TEXT NOT NULL,
    "finished_at"           DATETIME,
    "migration_name"        TEXT NOT NULL,
    "logs"                  TEXT,
    "rolled_back_at"        DATETIME,
    "started_at"            DATETIME NOT NULL DEFAULT current_timestamp,
    "applied_steps_count"   INTEGER UNSIGNED NOT NULL DEFAULT 0
)`;

export interface MigrationResult {
  applied: string[];
  // Copy of the database taken before applying to a database that already had
  // migrations, so an upgrade that goes wrong can't lose existing notes.
  backupPath?: string;
}

interface MigrationRow {
  migration_name: string;
  finished_at: number | null;
  rolled_back_at: number | null;
}

export function listMigrations(migrationsDir: string): string[] {
  return fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => fs.existsSync(path.join(migrationsDir, name, "migration.sql")))
    .sort();
}

export function applyMigrations(dbPath: string, migrationsDir: string): MigrationResult {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(MIGRATIONS_TABLE_SQL);
    const rows = db
      .prepare(
        `SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations"`,
      )
      .all() as unknown as MigrationRow[];

    const failed = rows.find((row) => row.finished_at === null && row.rolled_back_at === null);
    if (failed) {
      throw new Error(
        `migration ${failed.migration_name} failed earlier and was never completed; ` +
          `restore the database from its backup before starting again`,
      );
    }

    const done = new Set(
      rows.filter((row) => row.rolled_back_at === null).map((row) => row.migration_name),
    );
    const pending = listMigrations(migrationsDir).filter((name) => !done.has(name));
    if (pending.length === 0) return { applied: [] };

    let backupPath: string | undefined;
    if (done.size > 0) {
      backupPath = `${dbPath}.backup-${Date.now()}`;
      db.exec(`VACUUM INTO '${backupPath.replaceAll("'", "''")}'`);
    }

    const insert = db.prepare(
      `INSERT INTO "_prisma_migrations" (id, checksum, migration_name, started_at, applied_steps_count)
       VALUES (?, ?, ?, ?, 0)`,
    );
    const finish = db.prepare(
      `UPDATE "_prisma_migrations" SET finished_at = ?, applied_steps_count = 1 WHERE id = ?`,
    );
    const fail = db.prepare(`UPDATE "_prisma_migrations" SET logs = ? WHERE id = ?`);

    for (const name of pending) {
      const sql = fs.readFileSync(path.join(migrationsDir, name, "migration.sql"), "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");
      const id = randomUUID();
      insert.run(id, checksum, name, Date.now());
      try {
        // As Prisma does for SQLite: the script runs as written, not wrapped in a
        // transaction (Prisma's table-redefinition migrations toggle PRAGMAs that are
        // no-ops inside one).
        db.exec(sql);
      } catch (error) {
        fail.run(String(error), id);
        throw new Error(`migration ${name} failed: ${String(error)}`, { cause: error });
      }
      finish.run(Date.now(), id);
    }

    return { applied: pending, backupPath };
  } finally {
    db.close();
  }
}
