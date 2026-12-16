## reviewer-tests — round 1

Scope: `git diff origin/main...feat/note-model-rule-extraction` (HEAD 256be0f), checked against
issue #56 acceptance criteria and plan.md §4.

Suite: `npx vitest run` in `apps/server` passes (11 files, 209 tests). It also passes with
TZ=UTC, Pacific/Auckland, America/Los_Angeles and Pacific/Kiritimati, so the local-time date
assertions hold up across timezones (plan §2.3).

Coverage against the issue ACs: every AC has a router-level test through
`appRouter.createCaller({})`. That covers the exact example create, removing `@B` on update,
the no-markers note, blank/whitespace rejection on create and update with nothing saved, and
case-insensitive person/topic identity across notes. All plan §4 extractor, service/router and
test-DB-guard cases are present. The DB-backed tests check stored rows and counts, not mock
calls.

Spot-check mutations (each applied alone, suite run, then reverted; working tree confirmed clean).
I did not redo the ones the implementer already reports in its commit messages.
- Drop the `id desc` tie-break in `list` → "breaks createdAt ties by id" fails.
- Upsert `update: { name }` (rename on relink) → the router case-insensitive test and the
  service "keeps a person ... still referenced" test fail.
- Remove `.sort(byName)` → 2 tests fail.
- `setCompleted(false)` keeps the old timestamp → 2 tests fail.
- Extractor dedup keyed on the raw name → the dedup test fails.
- Lookbehind without `(["'` → the bracket/quote cases fail.
- `dueDateHasTime` hard-coded to false → extractor, service and router tests fail.
- Survived: see findings 1 and 2.

### Findings

1. **non-blocking**: `apps/server/src/services/note-service.ts:100-101`. The `source: "rule"`
   filter on the update's join deletes is untested. Changing it to delete every link
   (`where: { noteId: id }`) still passes all 209 tests. Nothing writes `enrichment` links
   yet, and plan §5 hands enrichment invalidation to #60, so this is not blocking now. #60
   (or a fixer round, if cheap) should add a test that seeds an `enrichment` `NotePerson` row
   directly via `db` and checks that `update` keeps it. If it's added now, it should also
   pin what happens when the same person is in the text with an existing enrichment link:
   `linkMarkers`' `create` would hit the `@@id([noteId, personId])` PK. That is #60's
   decision, but it is the case the test would expose.
2. **non-blocking**: `apps/server/src/services/note-service.ts:149,157`. NFC normalization at
   the service/DB layer isn't covered end to end. Replacing `normalizeMarkerKey(name)` in the
   upsert key with `name.toLowerCase()` passes the suite. `normalizeMarkerKey` itself is
   unit-tested (composed vs decomposed), and both sides currently call the same function, so
   the risk is low. A one-line router test would lock it down: create `@J\u00fcrgen` and
   `@Ju\u0308rgen`, expect one `Person` row.
3. **non-blocking**: `update` has no "non-string `text`" router test (create has one). Trivial,
   and indirectly covered because both procedures use the same `noteTextFields` schema.

No missing coverage on a risky edge case.

VERDICT: APPROVED

## reviewer-tests — round 2

Scope: `git diff 256be0f..3311d50` only (fix commit for the round-1 "fix now" findings).

### Verification

- Spot-checked one of the fixer's mutations: putting the old read-then-update `setCompleted`
  back makes both `setCompleted(true|false) racing a delete` tests fail with
  `PrismaClientKnownRequestError` (P2025) instead of NOT_FOUND. Reverted, and the tree is clean.
  The other mutations listed in the commit message were not redone.
- **Race tests are deterministic.** The `$extends` hook runs the delete inline, after the
  first `note.*` query resolves and before the service's next query. It uses the base `db`,
  so it doesn't recurse, and the `deleted` flag makes it fire exactly once. Nothing depends
  on timing. If an implementation skipped `db.note` entirely, the hook would never fire and
  the test would fail, not pass by accident. Passed in every run below.
- **Noon tests are timezone-independent.** The reference and the expected value are both
  built with the local `new Date(y, m, d, h, min)` constructor, and Dec 16–19 2026 has no
  DST transition in the zones checked. The full server suite passes under `TZ=UTC`,
  `Asia/Kolkata` and `America/St_Johns` (half-hour offsets). The fixer separately covered
  Auckland, LA and Kiritimati.
- Times that chrono marks as certain are still not pinned. The existing cases at lines 36,
  43 and 96 (14:00 / 17:00 / 09:00) would fail if `localNoon` were applied unconditionally.
- Round-1 findings 2 and 3 are closed. The NFC/NFD router test asserts one `Person` and one
  `Topic` row, and the fixer reports that it catches the `name.toLowerCase()` mutation. The
  non-string `text` test for `update` also checks that the stored text is unchanged.
- Re-completing still keeps the original timestamp under the new `updateMany` with
  `completedAt: null`. The existing test at `note-service.test.ts:138` advances the clock
  between the two completions, so it would catch a dropped `completedAt: null` condition.

### Findings

1. **non-blocking** (pre-existing, not from this diff): 1 of about 24 full-suite runs
   failed. The failure was in `notesRouter > create > links composed and decomposed
   spellings…` (TZ=UTC), and 21 reruns in a row passed. The likeliest cause is that
   reviewer-code ran the suite at the same moment against the same fixed-path
   `apps/server/prisma/test.db`, so the other process's `beforeEach` wipes interleave with
   this one. `fileParallelism: false` only serializes within one process. I didn't capture
   the failure output, so this cause is inferred, not confirmed. Parallel reviewers running
   `vitest` should be aware of it. A per-process DB path (e.g. suffixed with the pid,
   created in globalSetup) would remove it. This is a pipeline/infra follow-up, not a
   problem with this PR.

No missing coverage on a risky edge case in the fix round.

VERDICT: APPROVED
