## reviewer-code — round 1

Reviewed `origin/main...feat/note-model-rule-extraction` @ 256be0f (5 commits) against
issue #56 (body + comment), `plan.md` rev 2, and AGENT_RULES.

### Verification run
- `npm run lint`, `typecheck`, `build` (server) and `typecheck` (web): all clean.
- `npm test -w apps/server`: 11 files / 209 tests pass. Global setup recreates and migrates
  `apps/server/prisma/test.db` only.
- `prisma migrate diff --from-migrations … --to-schema-datamodel …`: no drift between
  `schema.prisma` and the committed migration. The migration only adds tables; `Entry`/`Tag`
  are untouched.
- Started the built server (`node dist/index.js`) against a scratch SQLite DB and ran the
  issue's AC over HTTP. `create("Discuss topic A with @B tomorrow 14:00 #release")` returns the
  text unchanged, the due date tomorrow 14:00 with `dueDateHasTime` true and source `rule`,
  person `B` and topic `release`. Updating without `@B` drops the person. Blank text returns
  BAD_REQUEST. `setCompleted`, `list` and `delete` (returning `{ id }`) work, and an unknown
  id returns NOT_FOUND. Also fired 12 parallel creates sharing `@X`, then 11 deletes
  interleaved with 11 creates of `@X`. Nothing failed and no P2002/FK errors occurred.
- Isolation: no new outbound calls. chrono-node is pure JS, and the test setup uses the local
  Prisma CLI with `CHECKPOINT_DISABLE=1`, never `npx`.

### Scope fidelity
Everything the issue asks for is present: the Note model with provenance, people/topics as
relations, the extractor on the server with `@person`, the documented "markers stay in text"
decision, the five service/router methods, synchronous extraction, case-insensitive identity,
`.extend(...shape)` instead of `.merge()`, and router-level validation tests. The web
`quick-add-parse.ts` is still there (copied, not moved), but #59 now explicitly owns deleting it
("the web copy of `quick-add-parse.ts` if still present"), and the issue forbids UI changes
here. Acceptable. No unrequested scope. The O1 `createdAt` default is not flagged, as instructed.

### Findings (most severe first)

1. **non-blocking — `apps/server/prisma/schema.prisma:45`: the `dueDateHasTime` comment is
   wrong for relative-day phrases.** The comment says the time is "chrono's implied noon". That
   holds for weekday and explicit dates ("fri", "Dec 20th"), but for `today`/`tomorrow`/
   `next week` chrono copies the **reference time of day**. With reference 2026-12-16 09:00,
   `extractRules("call @B tomorrow", ref).dueDate` is 2026-12-17 **09:00**. Since the
   reference is `createdAt`, a note captured at 23:30 saying "tomorrow" is stored as the next
   day at 23:30 local. So plan §2.3's reason for noon ("keeps the calendar date stable under
   small TZ offsets") does not hold for the most common date-only phrase. With a 1h offset
   between whoever reads the date and the server's TZ, it lands on a different calendar day.
   There's no bug today, because server TZ = user TZ in the MVP and consumers must use only the
   calendar date. But #57/#58 will read this comment as a guarantee. Two possible fixes:
   (a) in `extractRules`, when `!isCertain("hour")`, set the result to local 12:00 of the
   resolved day, which makes the comment and the plan's reasoning true and makes `dueDate`
   independent of the capture time; or (b) reword the comment to say the time is arbitrary
   when `dueDateHasTime` is false. (a) is preferred. The existing tests only assert the
   calendar day for `tomorrow`, so they don't catch this.

2. **non-blocking — `apps/server/src/extraction/rule-extractor.ts:11`: the marker token class
   leaves out combining marks (`\p{M}`), so some names get truncated.** `"@Ju\u0308rgen"`
   (NFD-composed Jürgen, which some macOS/IME input produces) extracts person `Ju`, and
   `"@अनिल"` extracts `अन`, because the Devanagari vowel signs are `\p{M}`. The remainder of
   the name is then silently dropped, and the truncated name becomes a separate `Person`.
   The fix is to add `\p{M}` to the continuation class (`[\p{L}\p{M}\p{N}_\-./]*`). The NFC key
   normalization already makes NFC and NFD spellings resolve to the same person. One test
   case would cover it.

3. **non-blocking — `apps/server/src/services/note-service.ts:109-116`: `setCompleted` is
   read-then-write outside a transaction.** If a `delete` lands between `findNoteOrThrow` and
   `note.update`, Prisma throws P2025, which reaches the client as INTERNAL_SERVER_ERROR
   instead of NOT_FOUND. `update` and `delete` both wrap their existence check in
   `$transaction`. Doing the same here (or catching P2025) would make all three methods
   behave the same way. This is unlikely with a single local user, so it's a consistency
   fix, not a correctness blocker.

No blocking findings. The design follows the existing service/router split, and the router
is thin. The test-DB guard (exact URL match in `setupFiles` plus a constant-only `rmSync` in
global setup) is sound, and the implementer's commit message records the manual `dev.db`
safety check.

VERDICT: APPROVED
