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
