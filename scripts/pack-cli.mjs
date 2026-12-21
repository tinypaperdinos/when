/* global console, process */
// Builds the installable `when` command: a self-contained npm package with the server
// bundled into one file, the built web app, the migrations, and a Prisma client with
// query engines for every supported platform — so installing it needs no build tools,
// no install scripts and no network, and it doesn't depend on this checkout afterwards.
//
//   npm run pack:cli            -> build/when-notes-<version>.tgz
//   npm install -g ./build/when-notes-<version>.tgz   (keep the ./, see the end)
//
// Run it in the devcontainer: the tarball works on every platform listed below.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERVER = path.join(ROOT, "apps/server");
const WEB = path.join(ROOT, "apps/web");
const BUILD = path.join(ROOT, "build");
const OUT = path.join(BUILD, "when-notes");

// Pre-release: the CLI is an extra way to run when, alongside the dev setup, not a release.
const VERSION = "0.1.0-pre";
// Prisma query engine targets: Apple Silicon macOS, and Linux on arm64 and x64.
const BINARY_TARGETS = ["darwin-arm64", "linux-arm64-openssl-3.0.x", "debian-openssl-3.0.x"];

const prismaCli = path.join(path.dirname(require.resolve("prisma/package.json")), "build/index.js");

function step(message) {
  console.log(`\n> ${message}`);
}

function run(command, args, options = {}) {
  execFileSync(command, args, { stdio: "inherit", cwd: ROOT, ...options });
}

function gitRevision() {
  try {
    const sha = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
    const dirty = execFileSync("git", ["status", "--porcelain"], { cwd: ROOT, encoding: "utf8" }).trim();
    return dirty ? `${sha}-dirty` : sha;
  } catch {
    return "unknown";
  }
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

step("building the web app");
run("npm", ["run", "build", "-w", "apps/web"]);
fs.cpSync(path.join(WEB, "dist"), path.join(OUT, "web"), { recursive: true });

step(`generating the Prisma client for ${BINARY_TARGETS.join(", ")}`);
// A copy of the schema whose generator writes into the package instead of
// node_modules/.prisma, with an engine for each target platform.
const schema = fs.readFileSync(path.join(SERVER, "prisma/schema.prisma"), "utf8");
const generator = /generator client \{[^}]*\}/;
if (!generator.test(schema)) throw new Error("schema.prisma: no `generator client` block");
const packSchema = schema.replace(
  generator,
  `generator client {
  provider      = "prisma-client-js"
  output        = ${JSON.stringify(path.join(OUT, "prisma-client"))}
  binaryTargets = ${JSON.stringify(BINARY_TARGETS)}
}`,
);
const packSchemaPath = path.join(BUILD, "pack-schema.prisma");
fs.writeFileSync(packSchemaPath, packSchema);
run(process.execPath, [prismaCli, "generate", "--schema", packSchemaPath], {
  env: { ...process.env, CHECKPOINT_DISABLE: "1" },
});
fs.rmSync(packSchemaPath);
if (!fs.existsSync(path.join(OUT, "prisma-client/runtime/library.js"))) {
  throw new Error("generated Prisma client has no bundled runtime");
}
for (const target of BINARY_TARGETS) {
  const engine = fs.readdirSync(path.join(OUT, "prisma-client")).find((f) => f.includes(target));
  if (!engine) throw new Error(`Prisma engine for ${target} was not generated`);
}

step("copying migrations");
fs.cpSync(path.join(SERVER, "prisma/migrations"), path.join(OUT, "migrations"), { recursive: true });

step("bundling the server");
await esbuild.build({
  entryPoints: [path.join(SERVER, "src/cli.ts")],
  outfile: path.join(OUT, "dist/cli.js"),
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  banner: { js: "#!/usr/bin/env node" },
  define: { "process.env.WHEN_VERSION": JSON.stringify(`${VERSION} (${gitRevision()})`) },
  logLevel: "warning",
  plugins: [
    {
      // The server imports `@prisma/client`; point that at the client generated above,
      // which stays a separate file next to its engines instead of being bundled.
      name: "packaged-prisma-client",
      setup(build) {
        build.onResolve({ filter: /^@prisma\/client$/ }, () => ({
          path: "../prisma-client/index.js",
          external: true,
        }));
      },
    },
  ],
});
fs.chmodSync(path.join(OUT, "dist/cli.js"), 0o755);

step("writing package.json");
fs.writeFileSync(
  path.join(OUT, "package.json"),
  JSON.stringify(
    {
      name: "when-notes",
      version: VERSION,
      description: "when: a capture-first note dump, running locally",
      private: true,
      license: "UNLICENSED",
      bin: { when: "dist/cli.js" },
      engines: { node: ">=22.13" },
      // No dependencies: the generated client carries its own copy of Prisma's runtime
      // (prisma-client/runtime/), which needs only Node built-ins.
    },
    null,
    2,
  ) + "\n",
);

step("packing");
const tarball = execFileSync("npm", ["pack", "--pack-destination", BUILD, "--silent"], {
  cwd: OUT,
  encoding: "utf8",
}).trim();
// Relative to the repo root, since the devcontainer and the host mount it at different
// paths, and with ./ on purpose: npm reads build/x.tgz as a GitHub "user/repo"
// shorthand and tries to clone it.
const tarballPath = `./${path.relative(ROOT, path.join(BUILD, tarball))}`;
console.log(`\nbuilt ${tarballPath}`);
console.log(`install from the repo root with: npm install -g ${tarballPath}`);
