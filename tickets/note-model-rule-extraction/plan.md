# Plan: Note model and server-side rule extraction (#56)

Source: GitHub issue #56 (body + comment). Follow-ups that depend on this: #57 (capture-first
main screen, consumes `notes.list/create/update/setCompleted`), #58 (people/topic columns,
relies on case-insensitive person/topic identity from this ticket), #59 (legacy removal),
#60 (enrichment interface, will write `source = enrichment`).

Revision 2 (after refiner round 1): §3.1 test-DB setup rewritten so it cannot touch the
developer's `dev.db` (B1); `delete` pinned to return `{ id }` (S1); O1 now states both
failure modes and the `textChangedAt` requirement (S2); display-name casing is an explicit
decision in §2.4 (S3); O2 asks for the web parser deletion to be scoped into #57/#59.

## 1. What "done" means

- A new Prisma `Note` model (plus `Person`, `Topic` and two join models) exists alongside the
  legacy `Entry`/`Tag` models, with a committed migration. `Entry`/`Tag` are untouched.
- `Note.text` is stored **exactly as received** (no trimming, no marker stripping). Derived
  data — `dueDate`, `dueDateHasTime`, linked people, linked topics — is stored next to it,
  each with a provenance value (`rule` now; `enrichment` exists in the enum but nothing
  writes it yet).
- A pure, synchronous, network-free rule extractor lives on the server
  (`apps/server/src/extraction/rule-extractor.ts`), derived from the web's
  `quick-add-parse.ts` logic and extended with `@person`. It takes `(text, referenceDate)`
  and returns `{ dueDate, dueDateHasTime, people, topics }`.
- `NoteService` + `apps/server/src/routers/note-router.ts`, registered as `notes:` on
  `appRouter`, exposes `create(text)`, `update(id, text)`, `setCompleted(id, completed)`,
  `list()`, `delete(id)` (returns `{ id }`). `create`/`update` run extraction
  synchronously; `update` fully replaces previous rule-derived data.
- People and topics are identified case-insensitively: `@b` and `@B` link to the same
  `Person` row (same for `#Release` / `#release`).
- Acceptance criteria from the issue all hold and are covered by router-level tests
  (`appRouter.createCaller({})`):
  - `create("Discuss topic A with @B tomorrow 14:00 #release")` → text unchanged, due date =
    tomorrow 14:00 local, `dueDateHasTime = true`, person `B`, topic `release`.
  - Updating the text without `@B` removes the person link.
  - A note with no markers/dates saves with `dueDate = null`, no people, no topics.
  - Empty / whitespace-only text is rejected by the router (create and update).
- No UI change. No new outbound network call.

## 2. Decisions (with reasoning, so reviewers can check against them)

### 2.1 Markers stay in the displayed text (issue asks to decide and document)

Markers (`@B`, `#release`, the date phrase) are **not** stripped for display. The note is
displayed as its raw `text`; #57 renders extracted data as separate badges (its scope says
so). Reasons:
- Stripping produces broken sentences: "Discuss topic A with @B tomorrow" → "Discuss topic A
  with". The `@B` is part of the sentence's meaning.
- Editing round-trips trivially: the edit field shows exactly what is displayed, which is
  exactly what is stored. No second "title" field that could drift from the text.
- Consequently, **no derived `title` column** is stored. The legacy parser's `title` output
  is dropped from the server extractor.

Documented in a short comment on the `Note` model in `schema.prisma` (one line: displayed
text is `text` verbatim; markers are not stripped) — the full reasoning lives here.

### 2.2 Reference date for relative dates = the note's `createdAt`

"tomorrow" only means something relative to a reference instant. Extraction uses the
note's `createdAt` as `referenceDate` on both create and update. Reasons:
- Extraction becomes a pure function of `(text, createdAt)` — truly recomputable, which is
  what AGENT_RULES "Extraction"/README "text is the source of truth" require. Re-running
  extraction on unchanged text never shifts the date.
- Fixing a typo days later in "call @B tomorrow" does not silently move the due date.

Trade-off: both choices have a failure mode, spelled out in **open question O1** (§6).
The short version: with `createdAt`, a date phrase *added or rewritten* in a later edit
resolves relative to the capture day and can be overdue the moment it is saved. The plan
implements `createdAt` as the default pending a human decision; switching later needs a
dedicated `textChangedAt` column (not `updatedAt`), see O1. The service gets an
injectable clock (`now: () => Date`, default `() => new Date()`) so `create` sets
`createdAt` explicitly to the same instant it uses as reference, and tests are
deterministic.

### 2.3 Date-only values and timezone

- Kept from the legacy parser: only the **first** date phrase chrono finds is used;
  `forwardDate: true`; `dueDateHasTime = result.start.isCertain("hour")`.
- Date-only phrases ("tomorrow", "fri") are stored as chrono's implied value (local 12:00
  of that day) with `dueDateHasTime = false`. Consumers (#57 grouping) must use only the
  calendar date when `dueDateHasTime` is false. Noon (rather than midnight) keeps the
  calendar date stable under small TZ offsets. Documented in a one-line comment on
  `dueDateHasTime` in the schema.
- chrono resolves in the **server process's local timezone**. For the MVP the server runs
  on the user's machine, so server TZ = user TZ. A hosted instance (README "Later") will
  need a client-supplied timezone — out of scope, see §5.
- Tests construct expected dates with the local-time `Date` constructor
  (`new Date(2026, 11, 17, 14, 0)`) and a fixed reference, so they pass in any CI timezone.

### 2.4 Marker syntax (`@person`, `#topic`)

One shared rule for both markers, intentionally slightly stricter than the legacy
`#([^\s#]+)`:
- A marker must be at the start of the text or preceded by whitespace (or an opening
  bracket/quote `(`, `[`, `"`, `'`). So `bob@example.com` creates no person and `C#` / 
  `issue#42` create no topic.
- Token: starts with a Unicode letter/digit/underscore, continues with letters, digits,
  `_`, `-`, `.`, `/`; trailing `.`, `-`, `/` are trimmed. So `with @B, tomorrow` → `B`;
  `@B.` at sentence end → `B`; `#release-2.1` → `release-2.1`; `@Jürgen` → `Jürgen`.
  Regex uses the `u` flag with `\p{L}\p{N}`.
- Bare `@` / `#`, `@ B`, `# tag` → nothing.
- Dedup case-insensitively within one text, keeping the first-seen casing
  (`@b ... @B` → one person `b`).
- **Display-name casing (explicit decision):** `Person.name` / `Topic.name` is the casing
  from the text that *created* the row, and is never rewritten by later links. Identity is
  the case-insensitive `key`; `name` is cosmetic. Accepted consequence: note 1 `@B`,
  note 2 `@b`, delete note 1 → the person is still shown as `B`, though no remaining text
  says `B`. So `name` is not strictly recomputable from the current texts. The row
  disappears once nothing references it (§2.7), and the next mention sets the casing
  again. A derived rule such as "casing from the oldest linked note, refreshed on
  relink/prune" would make it recomputable, but that adds a query per affected
  person/topic on every update/delete for a cosmetic field that only #58 displays. If #58
  finds the stale casing confusing, it can adopt that rule. Nothing in this ticket's
  schema blocks it.
- Normalization key: `name.normalize("NFC").toLowerCase()` — no locale-specific lowercase,
  no SQLite collation (Postgres portability).

### 2.5 Markers don't feed the date parser

Before calling chrono, the extractor replaces each matched marker span with spaces of
equal length (not removal — keeps indices aligned, no accidental word-joining). So
`@may` / `@Monday` / `#friday` produce a person/topic and **no** date. This generalizes the
legacy "strip tags before chrono" behavior to people.

### 2.6 Data model

```prisma
enum ExtractionSource {
  rule
  enrichment
}

model Note {
  id             String            @id @default(cuid())
  text           String
  completedAt    DateTime?
  dueDate        DateTime?
  dueDateHasTime Boolean           @default(false)
  dueDateSource  ExtractionSource? // null iff dueDate is null
  createdAt      DateTime          @default(now())
  updatedAt      DateTime          @updatedAt
  people         NotePerson[]
  topics         NoteTopic[]
}

model Person {
  id    String       @id @default(cuid())
  key   String       @unique // normalized (NFC + lowercase) name
  name  String       // first-seen casing
  notes NotePerson[]
}

model Topic { /* same shape as Person, with NoteTopic */ }

model NotePerson {
  noteId   String
  personId String
  source   ExtractionSource
  note     Note   @relation(fields: [noteId], references: [id], onDelete: Cascade)
  person   Person @relation(fields: [personId], references: [id], onDelete: Cascade)
  @@id([noteId, personId])
}

model NoteTopic { /* same shape as NotePerson */ }
```

Reasoning:
- Explicit join models (not implicit m2m like `Entry.tags`) because provenance is per link.
- `Person.key @unique` + `upsert` on `key` gives case-insensitive identity without loading
  every row into memory and without the concurrent-create race documented for the legacy
  `TagService.resolveConnections` (which we do **not** reuse — it's legacy and works on
  `Tag`).
- Enum on SQLite is already used by `Kind` in this schema, so it's supported by the
  installed Prisma (6.19).
- `Person`/`Topic` are separate tables from legacy `Tag` — no shared table with the code
  being removed in #59.
- `@@id([noteId, personId])`: a note links to a person at most once regardless of source.
  (If enrichment later finds the same person, the rule link wins per AGENT_RULES — #60's
  problem, but the PK already makes "never overwrite rule with enrichment" the natural
  behavior via skip-if-exists.)

Migration: `npx prisma migrate dev --name note_model -w apps/server` (or `npm run migrate
-w apps/server -- --name note_model`), committed under `apps/server/prisma/migrations/`.
Purely additive — no change to `Entry`/`Tag` tables.

### 2.7 Orphan people/topics are pruned

When an update or delete removes the last link to a `Person`/`Topic`, that row is
deleted in the same transaction (`deleteMany({ where: { notes: { none: {} } } })` —
portable Prisma relation filter, no raw SQL). Reason: people/topics are derived data;
an entity no text references isn't derivable from the text and would otherwise linger
(e.g. keep stale first-seen casing, or show up in #58 lists if a consumer forgets to
filter).

### 2.8 Text validation: reject blank, but never transform

Router input: `text: z.string().refine((s) => s.trim().length > 0, "Text is required")`.
Deliberately **not** `z.string().trim().min(1)` like the legacy schemas — `.trim()` would
mutate the stored raw text, violating "stores the raw text unchanged". A test asserts
that leading/trailing whitespace in valid text is preserved.

Schemas combine with `idInput.extend(noteTextFields.shape)` /
`idInput.extend(noteCompletedFields.shape)` — **not** `.merge()` (deprecated in zod 4,
issue comment).

### 2.9 Response shape

The service maps Prisma rows to a flat view so consumers don't deal with join rows:

```ts
type NoteView = {
  id: string; text: string;
  completedAt: Date | null; createdAt: Date; updatedAt: Date;
  dueDate: Date | null; dueDateHasTime: boolean; dueDateSource: ExtractionSource | null;
  people: { id: string; name: string; source: ExtractionSource }[];
  topics: { id: string; name: string; source: ExtractionSource }[];
};
```

People/topics within a note are ordered by name (case-insensitive compare in JS) for a
deterministic response. Note: dates arrive on the client as strings (AGENT_RULES
"Date fields cross the tRPC boundary as plain strings") — nothing to do here, but #57 must
honor it.

`list()` returns all notes (open and completed — #57 needs completed ones for "Done"),
ordered by `createdAt desc`, then `id` for ties. Grouping is #57's job, not this ticket's.

## 3. Task breakdown

1. **Dependency**: add `chrono-node` (`^2.10.1`, same as web) to `apps/server/package.json`
   dependencies; update `package-lock.json` via `npm install -w apps/server chrono-node`.
   chrono-node is pure JS with no network access.
2. **Schema + migration**: `apps/server/prisma/schema.prisma` per §2.6; new migration
   directory under `apps/server/prisma/migrations/`.
3. **Rule extractor** (new): `apps/server/src/extraction/rule-extractor.ts`
   - `export function extractRules(text: string, referenceDate: Date): RuleExtraction`
   - `RuleExtraction = { dueDate: Date | null; dueDateHasTime: boolean; people: string[]; topics: string[] }`
   - `export function normalizeMarkerKey(name: string): string` (used by the service for
     the `key` column so both sides agree).
   - No default for `referenceDate` (the service always passes `createdAt`; avoids hidden
     `new Date()` in a pure function).
   - Tests (new): `apps/server/src/extraction/rule-extractor.test.ts` — port the
     applicable cases from `apps/web/src/lib/quick-add-parse.test.ts` (date cases, tag
     cases, `C#`, bare `#`, `# tag`, dedup), drop the `title` assertions, add the
     person/edge cases from §4.
4. **Schemas** (new): `apps/server/src/services/note-schema.ts` — `noteTextFields`
   (`{ text }` per §2.8), `noteCompletedFields` (`{ completed: z.boolean() }`), exported
   inferred types. Reuses `idInput` from `schema-helpers.ts`.
5. **Service** (new): `apps/server/src/services/note-service.ts`, class `NoteService`
   - `constructor(db: PrismaClient, now: () => Date = () => new Date())`
   - `list()`, `create(text)`, `update(id, text)`, `setCompleted(id, completed)`,
     `delete(id)`; private helpers for "link markers" (upsert `Person`/`Topic` by `key`,
     create join rows with `source: "rule"`), "prune orphans", and "to view".
   - `create`: `const createdAt = this.now()`; `extractRules(text, createdAt)`; in one
     `db.$transaction(async (tx) => …)`: upsert people/topics, create note with
     `createdAt`, due fields (`dueDateSource: "rule"` iff a date was found), and join rows.
   - `update`: in one interactive transaction: load note (NOT_FOUND if missing), extract
     with `note.createdAt`, delete join rows where `source = "rule"`, upsert + relink,
     overwrite `text` and due fields (date found → `rule`; none → all three cleared),
     prune orphans.
   - `setCompleted(id, true)`: sets `completedAt = now()` **only if currently null**
     (idempotent — re-completing keeps the original timestamp). `false` → `null`.
     Does not touch text or extraction.
   - `delete(id)`: NOT_FOUND if missing; delete (joins cascade); prune orphans; in one
     transaction. Returns `{ id }` (same as legacy `TaskService.delete`; #57 consumes
     this shape).
   - Missing id → `TRPCError({ code: "NOT_FOUND" })`, same pattern as `TaskService`
     (`findUnique` check), for `update`, `setCompleted`, `delete`.
   - Tests (new): `apps/server/src/services/note-service.test.ts` for service-only logic
     (clock injection, idempotent completion, orphan pruning).
6. **Router** (new): `apps/server/src/routers/note-router.ts` exporting `notesRouter`
   (thin: Zod input → `new NoteService(db).method(...)`). Register `notes: notesRouter` in
   `apps/server/src/routers/app-router.ts`.
   - Tests (new): `apps/server/src/routers/note-router.test.ts` via
     `appRouter.createCaller({})` — all issue acceptance criteria, validation (§4 "Input
     validation"), case-insensitive person/topic identity, NOT_FOUND.
7. **Test database** (new infra — see §3.1 below).
8. **Web**: no change. `apps/web/src/lib/quick-add-parse.ts` stays (see §5 / O2).

### 3.1 Tests run against a real SQLite database

The acceptance criteria are about what ends up stored (links removed on edit, same
`Person` row for `@b`/`@B`, orphan pruning, transactional replace). Asserting these
against `vi.mock("../db")` call shapes (as the legacy router tests do) would only test
that certain Prisma calls were made, not that the data is right, and mocking interactive
`$transaction`/`upsert` is brittle.

**Safety requirement (hard):** nothing in the test setup may ever read from, write to, or
delete the developer's real database (`apps/server/.env` → `file:./dev.db`, which holds
work notes). Both destructive steps are guarded: the global file reset, and the
per-test table clearing in DB-backed test files. The design does not depend on
environment inheritance, `.env` loading order, or vitest's `test.env` reaching a given
process.

New file `apps/server/src/test/test-database.ts` (single source of truth):
- `export const TEST_DATABASE_PATH = path.resolve(__dirname, "../../prisma/test.db")` —
  absolute path, anchored to the file's own location (same idea as `resolveDatasourceUrl`).
- ``export const TEST_DATABASE_URL = `file:${TEST_DATABASE_PATH}` `` — **absolute** `file:`
  URL, so the Prisma CLI's "relative to schema.prisma" rule and `resolveDatasourceUrl`
  both leave it unchanged, and there is no cwd-dependent resolution.
- `export function assertTestDatabaseUrl(url: string | undefined): asserts url is string`
  — throws a clear error (`"Refusing to run: DATABASE_URL is not the test database: …"`)
  unless `url === TEST_DATABASE_URL`. An exact match is stricter than "ends in `test.db`"
  and still covers what the refiner asked for. A `dev.db`, an unset value, a relative
  `file:./test.db`, or a Postgres URL all fail.

`apps/server/vitest.config.ts`:
- `test.env: { DATABASE_URL: TEST_DATABASE_URL, CHECKPOINT_DISABLE: "1" }` (imported from
  `test-database.ts`, or the same `path.resolve` duplicated in the config if importing
  from `src/` is awkward under the config loader; then the global setup's assertion
  catches any drift).
- `test.globalSetup: ["./src/test/global-setup.ts"]`
- `test.setupFiles: ["./src/test/assert-test-database.ts"]`
- `test.fileParallelism: false` (the suite is small, and the DB-backed files must not race
  on one SQLite file).

`apps/server/src/test/global-setup.ts` (runs once, in the main vitest process):
1. `assertTestDatabaseUrl(TEST_DATABASE_URL)` and assert
   `path.basename(TEST_DATABASE_PATH) === "test.db"`. This is a belt-and-braces check on the
   constant itself, so an accidental edit of the constant fails loudly.
2. Delete `TEST_DATABASE_PATH` and `TEST_DATABASE_PATH + "-journal"` with
   `fs.rmSync(…, { force: true })`. These are the only files ever deleted, and they come
   from the asserted constant, never from an env var.
3. Run `prisma migrate deploy --schema <abs path to apps/server/prisma/schema.prisma>` via
   `child_process.execFileSync(process.execPath, [prismaCliPath, "migrate", "deploy",
   "--schema", schemaPath], { cwd: <apps/server>, env: { ...process.env, DATABASE_URL:
   TEST_DATABASE_URL, CHECKPOINT_DISABLE: "1" }, stdio: "inherit" })`.
   - `DATABASE_URL` and `CHECKPOINT_DISABLE` are set **explicitly in the child's `env`**
     and override anything inherited. Prisma's `.env` loading does not override variables
     already in the process environment, so `apps/server/.env` cannot win. Even if it
     did, `migrate deploy` only applies pending migrations and never drops data. That is
     why `migrate reset` is **not** used.
   - `prismaCliPath` is resolved from the locally installed package, not via `npx`: the
     `prisma` package's `bin` is `build/index.js` (per `package-lock.json`, hoisted to the
     root `node_modules`). Resolve it with
     `path.join(path.dirname(require.resolve("prisma/package.json")), "build/index.js")`
     (use `createRequire` if the file is ESM), and throw if the file doesn't exist. If the
     package's `exports` map blocks `prisma/package.json`, fall back to
     `npm exec --offline --no -- prisma …` with the same explicit `env`. **Never a bare
     `npx prisma`**, which can fall back to a network download (Isolation rule).
   - `CHECKPOINT_DISABLE=1` disables the Prisma CLI's update check (an outbound call).
4. After deploy, assert `fs.existsSync(TEST_DATABASE_PATH)`. This catches the case where
   the CLI silently wrote somewhere else.

`apps/server/src/test/assert-test-database.ts` (setup file, runs in every worker before
any test file): `assertTestDatabaseUrl(process.env.DATABASE_URL)`. `db.ts` builds its
client from `process.env.DATABASE_URL` at import, and DB-backed files clear tables in
`beforeEach`, so this guard is what makes the per-test cleanup unable to hit `dev.db`.
Legacy test files mock `../db`, but they also get `test.env`, so the assertion passes for
them and costs nothing.

DB-backed test files (`note-service.test.ts`, `note-router.test.ts`):
- `beforeEach`: `deleteMany` on `NotePerson`, `NoteTopic`, `Note`, `Person`, `Topic` via the
  real `db`.
- `afterAll`: `db.$disconnect()`.

Other notes:
- `.gitignore` already covers `*.db` and `*.db-journal`, so `test.db` needs no ignore change.
- CI (`npm ci` → `postinstall: prisma generate`, then `npm test`) needs no workflow change.
  CI has no `.env`, and `globalSetup` creates and migrates `test.db` itself.
- No `prisma generate` happens during tests (`migrate deploy` doesn't run it), so test
  runs don't rewrite the generated client.

If the human considers this infra out of scope, the fallback is mocked-db tests in the
legacy style plus a pure-function test of the "diff/replace" logic. That weakens the
"removing `@B` removes the link" criterion to a call-shape assertion. **Open question O3**
(refiner agrees with the real-DB approach).

## 4. Edge cases and error conditions (reviewer-tests checklist)

Rule extractor (pure, unit tests with a fixed reference date):
- No markers, no date → `{ dueDate: null, dueDateHasTime: false, people: [], topics: [] }`.
- Empty string / whitespace-only → same empty result (service never receives these, but the
  function must not throw).
- Date with time ("tomorrow 14:00", "fri 14:00") → `dueDateHasTime = true`, exact local time.
- Date only ("tomorrow", "by the 20th") → `dueDateHasTime = false`, correct calendar day.
- Past bare date ("Jan 3" with reference in December) resolves forward (`forwardDate`).
- Two date phrases → first one wins.
- Marker words that look like dates (`@may`, `@Monday`, `#friday`) → person/topic, no date.
- Date phrase adjacent to a marker ("@B tomorrow") → both extracted.
- Email address (`bob@example.com`) → no person; `C#`, `issue#42` → no topic.
- Bare `@`/`#`, `@ B`, `# tag` → nothing.
- Trailing punctuation: `@B,` / `@B.` / `(#release)` → `B` / `B` / `release`.
- Internal punctuation kept: `#release-2.1`, `@anna.k`.
- Unicode names: `@Jürgen`, `#Übergabe`.
- Duplicates with different casing (`@b @B`, `#Release #release`) → one entry each,
  first-seen casing.
- Multiple people/topics in order of appearance.
- Text is not modified (function doesn't return a stripped title at all).

Service / router (real DB, via `createCaller` where validation or wiring is involved):
- Issue AC: the exact `create("Discuss topic A with @B tomorrow 14:00 #release")` case,
  with the injected clock — text byte-identical, due date/has-time/source, person `B`
  (source `rule`), topic `release` (source `rule`).
- Update removes `@B` → person link gone; and `B` `Person` row pruned when no other note
  references it; **not** pruned when another note still links `B`.
- Update removes the date → `dueDate`, `dueDateHasTime`, `dueDateSource` all cleared.
- Update changes the date phrase → new date, resolved relative to `createdAt` (not the
  clock at update time — test by advancing the injected clock between create and update).
- Update with identical text → same derived data (idempotent).
- Update adds a new person/topic → linked; existing link to another person preserved
  correctly when still in text.
- Case-insensitive identity across notes: note 1 `@B`, note 2 `@b` → both link to the same
  `Person.id`, name stays first-seen `B`. Same for topics. (Router-level test — #58 relies
  on this.)
- No markers/dates → saved with empty derived data, `dueDateSource = null`.
- Input validation (router-level, per AGENT_RULES testing conventions): `""`, `"   "`,
  `"\n\t"` rejected on `create` and `update`; missing `text`; non-string `text`; empty `id`
  on `update`/`setCompleted`/`delete`; non-boolean `completed`.
- Leading/trailing whitespace in otherwise valid text is preserved verbatim (guards against
  someone "fixing" the schema to `.trim()`).
- NOT_FOUND for `update`, `setCompleted`, `delete` on an unknown id (router-level, assert
  the TRPC error code).
- `setCompleted(true)` sets `completedAt`; again `true` keeps the original timestamp;
  `false` clears it; doesn't alter text or derived data.
- `delete` removes the note and its join rows; prunes orphans; leaves shared people/topics.
- `list` returns completed and open notes, newest first, with flattened people/topics.
- `delete` returns exactly `{ id }` (router-level).
- Update failure mid-way doesn't leave partial links (covered by using a single
  transaction; not separately fault-injected — see §5).

Test-DB safety (unit tests for `src/test/test-database.ts`, no DB needed):
- `assertTestDatabaseUrl` throws for `undefined`, `""`, `"file:./dev.db"`, the absolute
  `dev.db` URL, the relative `"file:./test.db"`, `"file:/elsewhere/test.db"`, and a
  `postgresql://…` URL. It passes only for `TEST_DATABASE_URL`.
- `TEST_DATABASE_PATH` ends in `apps/server/prisma/test.db`.
- Manual check, recorded in the implementer's commit message rather than as an automated
  test: run `npm test -w apps/server` with an `apps/server/.env` pointing at a scratch
  `dev.db` containing a row, and confirm the row and file are untouched afterwards. Then
  temporarily break the setup-file guard (e.g. set `test.env.DATABASE_URL` to the dev URL)
  and confirm the run aborts before any test executes.

Mutation-test reminder (AGENT_RULES): the "only set completedAt if null", "prune orphans",
"`dueDateSource` iff date", and "marker must be preceded by whitespace" branches are new
conditionals — break each, confirm a specific test fails, revert.

## 5. Out of scope / deliberately not doing

- **Any UI change**, including using `notes.*` from the web (#57).
- **Deleting `apps/web/src/lib/quick-add-parse.ts`** — it's still used by the legacy
  `task-create-form.tsx` for live preview, and the issue forbids UI changes. AGENT_RULES
  says "move it to the server rather than duplicating it"; the server extractor is the new
  canonical copy and the web file dies with the legacy task form in #57/#59. No web code
  will import the server extractor. See **O2**, which asks the human to put the deletion
  into #57's or #59's scope explicitly.
- **Removing `Entry`/`Tag`/legacy routers/services** (#59). They coexist untouched; no
  data migration from `Entry` to `Note`.
- **Enrichment stage** (#60). The `enrichment` enum value exists; nothing writes it. How
  enrichment-sourced data is invalidated on text edit is #60's decision — this ticket's
  `update` deletes only `source = rule` joins and resets due fields wholesale (no
  enrichment-sourced due dates can exist yet).
- **Client timezone / hosted mode**: extraction uses server-local TZ (§2.3).
- **Non-English date parsing**: chrono's default English parser, same as legacy.
- **chrono false positives** in ordinary prose (e.g. "now", "may" as a verb in some
  contexts) — inherent to rule-based parsing; correction is by editing the text, per the
  product principle. Not filtered here.
- **Max text length**: not adding one (no requirement; not a capture-friction issue, but
  also not asked for).
- **Fault-injection tests for transaction rollback**: relying on Prisma's interactive
  transaction semantics.
- **Server-side grouping/filter procedures** (Overdue/Today/…, per-person lists) — #57/#58
  derive them from `notes.list`.

## 6. Open questions

- **O1 — reference date for relative dates on update (human decision; default
  `createdAt`).** Each option has a failure mode:
  - *Reference = `createdAt` (implemented default).* Failure: a date phrase **added or
    rewritten** in a later edit resolves relative to the capture day. A note captured
    Monday as "call @B" and edited Thursday to "call @B tomorrow" gets Tuesday. Edited to
    "call @B fri", it gets the Friday after Monday, which is already past. Either way the
    note is overdue the moment it's saved. This is likely the more common case for a
    capture-first app, where dates are often added later.
  - *Reference = time of the edit.* Failure: **any** edit to text that already contains a
    relative phrase moves the date. Fixing a typo in "call @B tomorrow" three days later
    pushes the due date three days out. Re-running extraction on unchanged text is no
    longer a no-op unless the update skips extraction when the text is unchanged.
  - The default stays `createdAt` because it is deterministic and recomputable from stored
    columns alone, and its failure is visible (the note shows as overdue), not silent.
  - If the human picks edit time, it must **not** use `updatedAt`, because `setCompleted`
    (and any future non-text write) bumps it and would silently shift dates on
    recompute. It needs a dedicated `textChangedAt DateTime` column, set on create and only
    when `update` receives text that differs from the stored text. Extraction then uses
    `(text, textChangedAt)` and stays a pure function of stored data. That is one schema
    column plus a few lines in `update`, so it can go into this ticket if the answer
    arrives before implementation.
- **O2 — web parser duplication (decided: keep for now).** The legacy web parser stays
  until the legacy task form is removed. The web package depends on `server` for types
  only, and a runtime import would pull server code (Prisma) into the Vite bundle or need
  a new shared package. **Request to the human:** explicitly add "delete
  `apps/web/src/lib/quick-add-parse.ts` and its test" to #57's or #59's scope, whichever
  removes `task-create-form.tsx`, so the temporary duplicate has an owner.
- **O3 — real-SQLite test DB (decided: yes)**, with the safety design in §3.1. The
  mocked-db fallback is described there.
