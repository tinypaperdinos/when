# Refiner notes: note-model-rule-extraction (#56)

## Round 1 (2026-12-16)

Read: issue #56 body + comment, `.claude/AGENT_RULES.md`, `README.md`, `plan.md`, and
the server code the plan builds on (`schema.prisma`, `db.ts`, `vitest.config.ts`,
`task-router.ts`/`task-service.ts`/`task-schema.ts`/`schema-helpers.ts`, legacy router
tests, `apps/web/src/lib/quick-add-parse.ts`, CI workflow, `.gitignore`,
`apps/server/.env.example`).

Overall: the plan is strong. It covers every acceptance criterion, decides and documents
marker display (§2.1), follows the issue comment's `.extend(B.shape)` note (§2.8), puts
case-insensitive identity in a router-level test (#58 depends on it), avoids `.trim()`
on the raw text, and keeps the work additive next to `Entry`/`Tag`. One blocking risk
in the new test infra, plus a few things the plan has to pin down.

### Blocking

**B1 — The test `globalSetup` can wipe the developer's real database (§3.1).**
The plan says `globalSetup` runs `prisma migrate reset --force --skip-seed` "against that
URL", and the URL comes from `test.env.DATABASE_URL` in `vitest.config.ts`. But
`test.env` sets the environment for test workers, and the plan never says it reaches the
`globalSetup` process or the Prisma CLI child it starts. If `DATABASE_URL` isn't passed
to that child explicitly, the Prisma CLI loads `apps/server/.env`, whose value
(`.env.example`) is `file:./dev.db`. A forced reset would then delete the user's real
note database. This app holds work notes, so that is the worst failure it can have, and
neither CI nor a reviewer would catch it, because CI has no `.env`. The plan has to say:
- Don't use `migrate reset`. Delete `prisma/test.db` (and `-journal`), then run
  `prisma migrate deploy`. Run against the wrong DB, `deploy` only applies pending
  migrations and doesn't wipe anything.
- Pass `DATABASE_URL=file:./test.db` and `CHECKPOINT_DISABLE=1` explicitly in the child
  process's `env`, not by relying on `test.env` or the inherited environment.
- Assert in `globalSetup` that the resolved URL ends in `test.db` before touching
  anything, and fail loudly if it doesn't.
- Run the CLI from the installed package (e.g. `process.execPath` +
  `require.resolve("prisma/build/index.js")`, or `npm exec --offline prisma`), never a
  bare `npx prisma`. If `npx` can't resolve a local binary it falls back to the network,
  which breaks the Isolation rule in tests.
- If the plan keeps `migrate reset` anyway, it also needs `--skip-generate`: Prisma 6's
  reset re-runs `prisma generate` and rewrites the generated client on every test run.

### Should fix in the plan (non-blocking individually, but cheap to pin now)

**S1 — `delete` return value is left as "implementer's choice" (§3 step 5).** #57
consumes this procedure. Pick one: `{ id }`, which matches `TaskService.delete`.

**S2 — O1 trade-off is understated (§2.2).** The plan names only the "rewrite the date
phrase later" downside of using `createdAt`. The more common case is worse: a note
captured Monday as "call @B", edited Thursday to "call @B tomorrow" or "call @B fri",
gets a due date of Tuesday or last Friday. That is already overdue the moment it's saved,
because `forwardDate` is relative to Monday. Using edit time instead has the opposite
flaw: fixing a typo in "call @B tomorrow" days later moves the date. The plan should
state both failure modes so the human decides with full information (see O1 below).

**S3 — `Person.name` / `Topic.name` "first-seen casing" isn't recomputable from text.**
Note 1 `@B`, note 2 `@b`, delete note 1: the Person is still named `B`, though no
remaining text says `B`. That's minor, and #58 shows the name. Either accept it and say
so in §2.4/§2.7, or define the name as derived, e.g. "casing from the oldest linked note",
refreshed during relink/prune. Don't block on it. Just make it a stated choice, not an
accident.

### Checked and fine (no action)

- chrono's implied hour for date-only results is 12:00, so the §2.3 noon claim holds.
  `isCertain("hour")` matches the legacy behavior.
- Prisma enums on SQLite already work in this schema (`Kind`). An explicit join model
  is the right call for per-link provenance. `deleteMany({ where: { notes: { none: {} } } })`
  is portable.
- `.gitignore` covers `*.db` / `*.db-journal`. CI needs no change, provided `globalSetup`
  applies migrations (B1).
- Legacy router tests use `vi.mock("../db")` per file, so they won't touch the real test
  DB. `db.ts` creates the PrismaClient lazily, so importing it in mocked files is harmless.
- `fileParallelism: false` costs almost nothing at this suite size.
- Concurrency: SQLite serializes writers, and a local single-user app sees little
  concurrent writing. Relying on interactive transactions is fine for the MVP.
- Scope: the plan doesn't over-reach. Person/Topic tables and orphan pruning both follow
  from the issue's "people/topics as relations" requirement. The legacy code is left alone.

### Open questions: refiner view

- **O1 (reference date on update) — not blocking. Surface to the human with both failure
  modes (S2).** Either option is a few lines inside `update`. If the human doesn't answer,
  `createdAt` is an acceptable default: it's deterministic, recomputable from stored
  columns, and typo-safe. If the human picks edit time, it must **not** use `updatedAt`,
  because `setCompleted` bumps it and that would silently shift dates. Use a dedicated
  `textChangedAt` column, set only when the text actually changes, so extraction stays a
  pure function of stored data.
- **O2 (web parser duplication) — not blocking. Agree with the plan.** The web package
  depends on `server` for types only (`main` is `app-router.ts`, which pulls in Prisma).
  A runtime import would drag server code into the Vite bundle, or need a third shared
  package, which is over-scoped here. Ask the human to add "delete
  `apps/web/src/lib/quick-add-parse.ts`" to #59's (or #57's) scope explicitly so the
  temporary duplicate has an owner.
- **O3 (real SQLite test DB) — not blocking as a decision. Agree with the plan**, since
  mocked call shapes can't show that "removing `@B` removes the link". But the setup
  must be done as B1 describes.

VERDICT: REVISE

## Round 2 (2026-12-16)

Scope: only the revision-2 changes (§1, §2.2, §2.4, §3 step 5, §3.1, §4 "Test-DB safety",
§5, §6 O1–O3). Re-checked against `apps/server/src/db.ts`, `vitest.config.ts`,
`package.json`, and the `prisma` entry in `package-lock.json`.

### Round-1 findings

- **B1: resolved.** `migrate reset` is gone. The only files deleted are derived from
  an asserted constant, not from an env var. The child's `DATABASE_URL`/`CHECKPOINT_DISABLE`
  are set explicitly, and Prisma's dotenv doesn't override existing env vars. The CLI comes
  from the local package (lockfile confirms `bin: build/index.js`), with an `--offline --no`
  fallback and no bare `npx`. The absolute `file:` URL goes through `resolveDatasourceUrl`
  unchanged (it returns absolute paths as-is). The exact-match guard in `setupFiles` runs
  before any test file imports `db.ts`. That covers the per-test `deleteMany`, which I
  hadn't explicitly flagged in round 1. The post-deploy `existsSync` check is a good
  extra. No `prisma generate` runs during tests, so `--skip-generate` is no longer needed.
- **S1: resolved.** `delete` returns `{ id }`, with a router-level test (§4).
- **S2: resolved.** O1 now states both failure modes with concrete examples. It says the
  `createdAt` failure is probably the more common one, and it specifies `textChangedAt`
  (not `updatedAt`) if the human chooses edit time.
- **S3: resolved.** §2.4 makes first-creator casing an explicit, accepted decision. It
  names the non-recomputable consequence and leaves #58 a clear path to change it.
- **O2: resolved.** The deletion request is now addressed to the human, for #57 or #59.

### New in revision 2: problems introduced

None blocking. One note for the implementer, no plan change needed:

- **N1: the manual safety check (§4, last bullet) mustn't touch a real `.env`/`dev.db`.**
  Right now `apps/server/.env` doesn't exist in this checkout, but on a developer machine
  it would, and it would hold work notes. The implementer should create the scratch
  `.env`/`dev.db` only if neither exists, back up and restore any that do, and remove the
  scratch files afterwards. The plan already says "scratch `dev.db`"; this just makes
  sure an implementer doesn't overwrite a real one to set up the check.

### Checked and fine

- Importing `test-database.ts` (which uses `__dirname`) from `vitest.config.ts` works.
  Vite's config bundler rewrites `__dirname` per source file, and the plan has a
  duplicate-constant fallback that the global-setup assertion protects.
- The `package.json` has no `"type": "module"`, so `require.resolve` works as is in
  global setup. The `createRequire` note is only a contingency.
- In the deliberately broken manual run (`test.env` set to the dev URL), global setup still
  works only on the constant `test.db`, and the setup-file guard aborts before any test.
  So the check proves what it claims.

The plan is ready to implement. O1 stays a human decision with a safe default.

VERDICT: APPROVED
