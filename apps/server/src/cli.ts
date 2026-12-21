import { spawn } from "node:child_process";
import fs from "node:fs";
import type { Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

// Entry point of the packaged `when` command (built by scripts/pack-cli.mjs): applies
// migrations to a database in the user's data directory, then serves the API and the
// built web app on 127.0.0.1 and opens it in the browser.

const HELP = `Usage: when [options]

Starts when on this machine and opens it in your browser. Ctrl+C stops it.

Options:
  -p, --port <port>      Port to listen on (default 4610, or WHEN_PORT)
      --data-dir <dir>   Where notes are stored (default ${defaultDataDir()}, or WHEN_DATA_DIR)
      --no-open          Don't open the browser
  -v, --version          Print the version
  -h, --help             Show this help

Environment:
  WHEN_ENRICHER          Enrichment provider (default none: no network calls)
`;

export function defaultDataDir(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
): string {
  if (platform === "darwin") return path.join(home, "Library", "Application Support", "when");
  return path.join(env.XDG_DATA_HOME || path.join(home, ".local", "share"), "when");
}

// Package layout: dist/cli.js next to web/ and migrations/. Run from source (tsx
// src/cli.ts) it falls back to the repo's own build output and migrations.
function packagePaths() {
  const root = path.resolve(__dirname, "..");
  const packaged = fs.existsSync(path.join(root, "migrations"));
  return packaged
    ? { webDir: path.join(root, "web"), migrationsDir: path.join(root, "migrations") }
    : {
        webDir: path.resolve(root, "../web/dist"),
        migrationsDir: path.join(root, "prisma", "migrations"),
      };
}

function openBrowser(url: string) {
  const command = process.platform === "darwin" ? "open" : "xdg-open";
  const child = spawn(command, [url], { detached: true, stdio: "ignore" });
  child.on("error", () => {
    // No opener (e.g. a headless Linux box): the URL is already printed.
  });
  child.unref();
}

// Whether a `when` server already answers on this URL — so launching it twice just
// opens the running one instead of failing on the busy port.
async function isWhenRunning(url: string): Promise<boolean> {
  try {
    const res = await fetch(`${url}/trpc/notes.list`, { signal: AbortSignal.timeout(1000) });
    const body = (await res.json()) as { result?: { data?: unknown } };
    return res.ok && Array.isArray(body.result?.data);
  } catch {
    return false;
  }
}

// Node 22/24 flag node:sqlite (used only for migrations) as experimental on every load;
// it's a fixed dependency here, so that line is noise for someone running `when`.
function silenceSqliteWarning() {
  const emitWarning = process.emitWarning.bind(process);
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    if (String(warning).includes("SQLite is an experimental feature")) return;
    return (emitWarning as (...args: unknown[]) => void)(warning, ...rest);
  }) as typeof process.emitWarning;
}

function fail(message: string): never {
  console.error(`when: ${message}`);
  process.exit(1);
}

async function main() {
  let args;
  try {
    ({ values: args } = parseArgs({
      options: {
        port: { type: "string", short: "p" },
        "data-dir": { type: "string" },
        "no-open": { type: "boolean" },
        version: { type: "boolean", short: "v" },
        help: { type: "boolean", short: "h" },
      },
    }));
  } catch (error) {
    fail(`${(error as Error).message}\n\n${HELP}`);
  }

  if (args.help) {
    process.stdout.write(HELP);
    return;
  }
  if (args.version) {
    console.log(process.env.WHEN_VERSION ?? "dev");
    return;
  }

  const port = Number(args.port ?? process.env.WHEN_PORT ?? 4610);
  if (!Number.isInteger(port) || port < 1 || port > 65535) fail(`invalid port: ${args.port}`);
  const url = `http://127.0.0.1:${port}`;
  const shouldOpen = !args["no-open"];

  const dataDir = path.resolve(args["data-dir"] ?? process.env.WHEN_DATA_DIR ?? defaultDataDir());
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, "when.db");

  const { webDir, migrationsDir } = packagePaths();
  silenceSqliteWarning();
  const { applyMigrations } = await import("./migrations/apply-migrations");
  try {
    const { applied, backupPath } = applyMigrations(dbPath, migrationsDir);
    if (backupPath) console.log(`backed up notes to ${backupPath}`);
    for (const name of applied) console.log(`applied migration ${name}`);
  } catch (error) {
    fail((error as Error).message);
  }

  // Set before the server modules load: the Prisma client reads it when created.
  process.env.DATABASE_URL = `file:${dbPath}`;
  const { createApp } = await import("./app");
  const { serveBuiltWeb } = await import("./serve-built-web");
  const { db } = await import("./db");
  const { enricher } = await import("./enrichment/configured-enrichment");

  if (!fs.existsSync(path.join(webDir, "index.html"))) {
    fail(`no built web app in ${webDir}; build it with npm run build -w apps/web`);
  }
  const app = createApp();
  serveBuiltWeb(app, webDir);
  const server: Server = app.listen(port, "127.0.0.1");

  server.on("error", async (error: NodeJS.ErrnoException) => {
    if (error.code !== "EADDRINUSE") fail(error.message);
    if (await isWhenRunning(url)) {
      console.log(`when is already running at ${url}`);
      if (shouldOpen) openBrowser(url);
      process.exit(0);
    }
    fail(`port ${port} is in use by another program; pick another with --port`);
  });

  server.on("listening", () => {
    console.log(`when is running at ${url}`);
    console.log(`notes: ${dbPath}`);
    if (enricher.name !== "none") console.log(`enrichment: ${enricher.name}`);
    console.log("press Ctrl+C to stop");
    if (shouldOpen) openBrowser(url);
  });

  const stop = () => {
    server.close();
    void db.$disconnect().finally(() => process.exit(0));
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

if (require.main === module) {
  void main();
}
