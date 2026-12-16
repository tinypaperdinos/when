# Agent pipeline rules

Shared conventions for every agent in the `/ticket` pipeline (planner, plan-refiner,
implementer, reviewer-code, reviewer-tests, fixer, meta-auditor). Read this file before
starting work. `meta-auditor` owns and updates this file — other agents should treat it
as read-only.

## Product scope

Rescoped by the human on 2026-12-16 — see `README.md` for the full scope. `when` is a
capture-first note dump, not a TickTick-style task manager: one input, enter, done;
structure is extracted from the note text, never entered by hand.

- **Capture must stay frictionless.** Never add a required field, confirmation step, or
  blocking wait (network, LLM, slow parse) between typing a note and it being saved.
- **The raw text is the source of truth.** Extracted data is derived and must be
  recomputable from the text alone. Corrections happen by editing the text (which
  re-runs extraction), not through a separate metadata editor.
- **Legacy code being replaced**: the `Entry` model with its `kind: task | event`
  discriminator, `task-router`/`event-router`/`tag-router` and their services, and the
  FullCalendar-based calendar page are from the old scope. Don't extend them or build
  new features on them; tickets replace or remove them. Out of MVP scope unless a ticket
  says otherwise: calendar view, notifications, global capture hotkey.

## Isolation

`when` is used for work notes that must not leave the machine, so the default build
makes **no outbound network calls** — none from the server, none from the browser (no
CDN scripts, web fonts, analytics, or remote images). Any feature that needs the network
(LLM enrichment, sync) must be off unless explicitly enabled through server config, and
must leave the app fully working when disabled. A ticket that adds an external call
without such a switch is a blocking `reviewer-code` finding.

## Extraction

Two stages, both server-side:

1. **Rule stage** — always on, synchronous, runs on create and on every text edit:
   natural-language dates via `chrono-node`, `@person`, `#topic`. Start from the
   existing `apps/web/src/lib/quick-add-parse.ts` logic (move it to the server rather
   than duplicating it).
2. **Enrichment stage** — optional, asynchronous, never on the capture path. A
   provider-agnostic interface (LLM, local model, or none); `none` is the default.

Every derived field records which stage produced it. Explicit markers win: a rule-stage
result (e.g. an explicit `@B` or a parsed date) is never overwritten by enrichment.

## Tech stack

Decided 2026-07-25, data model and calendar revised 2026-12-16 with the rescope. Don't
deviate from this without the human explicitly changing it.

- **Repo layout**: npm workspaces monorepo, `apps/web` (frontend) and `apps/server`
  (backend), so the frontend can `import type { AppRouter } from "server"` for tRPC's
  type inference. Package manager: npm (matches `.github/workflows/ci.yml` and the
  allow-listed `npm *` commands in `.claude/settings.json`).
- **Frontend** (`apps/web`): Vite + React + TypeScript. Routing via TanStack Router.
  Data fetching via TanStack Query, wired to the backend through
  `@trpc/tanstack-react-query` — never hand-write a `fetch()` call or a manual type for
  API responses; if a component needs server data, it goes through a tRPC procedure.
- **Backend** (`apps/server`): Express + TypeScript, with tRPC as the API layer
  (`@trpc/server/adapters/express`). tRPC procedures are thin — input validation via Zod,
  then delegate to an OOP service class (e.g. `NoteService`). Business logic (extraction,
  grouping, overdue checks) lives in the service
  classes, not in the procedure definitions. Don't introduce NestJS or a second
  routing/DI layer — tRPC already owns routing.
- **Router filenames are singular, exports/registration are plural**:
  `apps/server/src/routers/<entity>-router.ts` (e.g. `note-router.ts`) exports/registers
  a plural name (`notesRouter`, `notes:` on `appRouter`). Don't pluralize the filename
  to match the export. Full reasoning: `tickets/_audits/2026-08-20.md`.
- **Database**: Prisma ORM, SQLite for now. Write queries so they don't rely on
  SQLite-specific behavior (avoid raw SQL where possible) since the migration path to
  Postgres is a one-line datasource change in `schema.prisma`, not a rewrite — don't
  break that.
- **Data model**: a single `Note` entity — the raw `text` as typed, a completion
  timestamp (any note can be ticked off, none must be), and timestamps. Extracted data
  (due date and whether it has a time, people, topics) is stored alongside as derived
  fields with their provenance (see "Extraction"). People and topics are relations, not
  Prisma scalar lists (unsupported on SQLite). No task/event distinction.
- **Calendar UI**: none in the MVP. FullCalendar is legacy from the old scope; don't add
  new usages.
- **`Date` fields cross the tRPC boundary as plain strings, not `Date` objects** — no
  `superjson` (or equivalent) transformer is configured in `apps/server/src/trpc.ts` /
  `apps/web/src/trpc.ts`, so the type inferred from `AppRouter` says `Date` but the
  runtime value is a string. Before rendering, sorting, or calling a `Date` method on
  a date field (`dueDate`, `createdAt`, etc.), either add `transformer: superjson` to both
  `trpc.ts` files, or treat the value as a string explicitly (e.g. `new Date(note.dueDate)`).
  Full reasoning: `tickets/_audits/2026-07-26.md`.
- **Styling** (decided 2026-07-26): Tailwind CSS. Extend the theme (colors, spacing,
  type scale, radii, etc.) as individual component/feature tickets need it — design
  choices land incrementally with the tickets that need them, not as one big future
  theming ticket.
- **Component library**: generic, reusable, tested components live under
  `apps/web/src/components/ui/` (buttons, inputs, date-time picker, tags, layout
  primitives, etc.), built and reviewed before the feature tickets that consume them.
  Browse them via a lightweight in-app demo route, not Storybook — Storybook is a
  deliberately deferred, tracked addition, not a rejected one; don't introduce it
  unprompted.

## Code comments

Credo: **make the code self-explanatory instead of adding bloated comments.** Good
naming and small, obviously-scoped functions are the default way to communicate intent —
reach for a comment only when that's not enough.

- Default to no comment. Only add one when it captures a non-obvious *why* — a hidden
  constraint, a rejected alternative and the reason it was rejected, a workaround for a
  specific bug, or behavior that would genuinely surprise a reader. If deleting the
  comment wouldn't leave a reader confused, delete it.
- Never write a comment that only makes sense with context the reader of the *code*
  doesn't have — a reviewer's name, a PR number, a review-thread back-and-forth, "per
  the ticket," "as discussed," "fixed per feedback." That context belongs in the commit
  message or the PR/review thread, not the source file — it rots the moment the
  conversation that produced it is no longer at hand.
- Don't narrate what the code does line-by-line; well-named identifiers already do that.
  A comment earns its place by adding information the code itself can't carry.
- No multi-paragraph explanations inline. If a decision needs that much justification,
  it belongs in `plan.md`/`ticket.md`/the commit message, with at most a one-line pointer
  left in the code if a future reader would otherwise be stuck.
- This applies to comments you didn't write too: if a refactor brings you through code
  with a comment that violates the above (bloated, narrating the obvious, or only
  meaningful with PR/review/prompt context), eliminate or shorten it as part of the
  change rather than leaving it. Don't go out of your way to hunt for these outside the
  code you're already touching — this is opportunistic cleanup, not a standalone pass.

## Testing conventions

- **A test that calls a service method directly isn't coverage for validation/
  transformation that actually lives in the router's Zod schema** (`.trim()`,
  `.nullable()`, a format regex, etc.) — the service only ever receives already-valid
  input. Test that behavior through the real router (`appRouter.createCaller({})`), not
  just the service. Recurred as a round-1 blocking `reviewer-tests` finding, with the
  identical root cause, across three separate tickets (title trimming, `notes: null`,
  malformed/nullable date fields) — each cost a full extra fix round that writing the
  router-level test up front would have avoided. Full reasoning:
  `tickets/_audits/2026-08-20.md`.
- **Before treating a new or changed conditional branch as covered, mutation-test it
  yourself**: temporarily break it, confirm the specific test you're relying on actually
  fails, then revert. This is what `reviewer-tests` already does every round; doing it
  during implementation avoids a guaranteed round-2 fix loop. Watch especially for files
  that had zero test coverage before the ticket touched them — there's no existing
  suite to lean on, so a missing or non-discriminating test is easy to miss. This exact
  gap shipped a real data-loss bug in one ticket and an untested fix in another. Full
  reasoning: `tickets/_audits/2026-08-20.md`.

## Ticket state

Each ticket lives in `tickets/<slug>/` — a plain top-level directory, deliberately *not*
under `.claude/`. Ticket-running agents should never need to read or write anything
under `.claude/agents/` or `.claude/skills/` — only `meta-auditor`, via the separate
human-invoked `/audit` flow, legitimately touches `.claude/`. Keeping ticket data out of
that tree means a permission prompt for `tickets/**` reads unambiguously as "ticket
work," and a prompt under `.claude/` reads unambiguously as "pipeline config change" —
don't blur that line by writing ticket state anywhere under `.claude/`.

`tickets/_audits/<date>.md` is the one exception not tied to a ticket slug (the
underscore prefix keeps it visually out of the way of real slugs) — `meta-auditor`'s
full findings/reasoning per audit run, kept out of this file. See "What meta-auditor
looks for" below.

- `ticket.md` — the original scope/requirements. Never edit this. It's the source of
  truth for "did we build the right thing." If the ticket came from a GitHub issue, this
  is a short pointer (issue number + URL), not a copy of the body — read the issue body
  *and* comments instead of relying on a duplicate, with:
  ```
  gh issue view <number> --json title,body,comments --jq '"# " + .title, "", .body, (.comments[] | "", "--- comment by \(.author.login):", .body)'
  ```
  Don't use `gh issue view <number> --comments` for this: outside a terminal it prints
  only the comments and drops the body. The human's comments on the issue are part of
  the ticket: where one refines or contradicts the body, the comment wins. If the
  ticket came from inline text or a file, this holds the full text verbatim.
- `plan.md` — current plan, owned by `planner`, revised in place across refine rounds.
- `refiner-notes.md` — one entry per refine round, appended by `plan-refiner`.
- `review-notes-code.md` / `review-notes-tests.md` — one entry per review round, each
  appended only by its own reviewer (`reviewer-code` / `reviewer-tests` respectively).
  Deliberately separate files, not a shared `review-notes.md`: the two reviewers run in
  parallel, and two agents appending to the same file concurrently is a real race — it
  happened on the very first ticket run through this pipeline, silently dropping one
  reviewer's findings. Never have two agents write to the same file in the same round.
- `status.md` — single current state line, one of: `planning`, `refining`, `implementing`,
  `reviewing`, `fixing`, `pr-opened`, `stuck-needs-human`, `done`. Whoever transitions the
  state updates this file. **In practice `done` is never written** — the pipeline's last
  write is `pr-opened`, right before `gh pr ready`; merging happens outside any agent's
  turn. A lingering `pr-opened` after merge is expected, not a bug — don't "fix" it by
  having some agent start writing `done` unilaterally; that's a deliberate pipeline
  change, not a documentation fix. Full reasoning: `tickets/_audits/2026-07-26.md`.

## Committing ticket state

Ticket files (`ticket.md`, `plan.md`, `refiner-notes.md`, `review-notes-*.md`,
`status.md`) are real, valuable history — commit them, don't gitignore them. But don't
commit them on every stage transition; that produces a stream of small "chore: status
now X" commits that clutter `git log` alongside the actual code commits. Instead, edit
them freely and leave them uncommitted through planning/refining/implementing/reviewing,
and commit the whole `tickets/<slug>/` folder in **one commit**, separate from code
commits (`implementer`'s and `fixer`'s commits stay their own commits, as real work),
at whichever of these happens first:
- right before the PR is marked ready for review, or
- the moment `status.md` is set to `stuck-needs-human`, so the escalation reason isn't
  left sitting unpushed in a local working tree.

## Branch and PR conventions

- Feature branch: `feat/<slug>`, cut from `main`.
- Never push directly to `main`. Never merge a PR — merging is the human's job.
- Open the PR as a draft as soon as the branch has a first commit, so CI runs early. Mark
  it ready-for-review only after the fix loop closes out.
- **Local `main` predictably lags behind `origin/main`** in this environment (already-
  merged sibling PRs missing from it). Before computing a diff against `main` (branching,
  reviewing, or scoping a re-review), fetch/update the local ref or diff against
  `origin/main` directly — don't rediscover this workaround from scratch each time. Full
  reasoning: `tickets/_audits/2026-08-20.md`.

## PR comment conventions

Decided 2026-08-20, at human request, for review-process transparency — the review/fix
loop previously only surfaced in `tickets/<slug>/review-notes-*.md`, invisible on the PR
itself until hand-off.

- `reviewer-code`/`reviewer-tests` post each finding as an inline PR review comment
  (anchored to the file/line, `commit_id` = current HEAD) *in addition to* writing
  `review-notes-*.md` — the notes file stays the authoritative full record other agents
  (`fixer`, later review rounds) read; the PR comments are a live projection of it for
  human visibility, not a replacement. Each round also gets one short summary comment
  with the verdict and a one-line-per-finding recap, so a human skimming the PR sees the
  verdict without opening every thread.
- If GitHub rejects an inline comment with a 422 "not part of the diff" (the finding's
  line isn't in the PR's visible diff), don't retry against a different line — fold that
  finding into the round-summary comment instead.
- `fixer` replies on each addressed finding's thread with the fix commit SHA and what
  changed, then resolves the thread via the GraphQL `resolveReviewThread` mutation. For a
  finding it disagrees with or leaves unfixed, it replies explaining why and leaves the
  thread open — an unresolved thread is a deliberate signal for the orchestrator/human,
  not something to silently close.
- Exact `gh`/GraphQL command shapes live in `reviewer-code.md`/`reviewer-tests.md`'s
  "Posting findings to the PR" section and `fixer.md`'s "Closing the loop on the PR"
  section — don't duplicate them here, keep this section to the policy.

## Iteration caps

- Plan refinement: max 2 revision rounds. If `plan-refiner` still says `REVISE` after
  round 2, set `status.md` to `stuck-needs-human` and stop — do not loop further.
- Review/fix: max 2 fix rounds. If blocking findings remain after round 2, set
  `status.md` to `stuck-needs-human` and stop.
- "Stuck" is a normal, expected outcome, not a failure to hide. Leave a clear reason in
  the relevant notes file.

## Re-review scope (round 2+)

When `reviewer-code`/`reviewer-tests` are called again after a fix round, scope the
review to what changed since the last approved round — not a full re-audit. Measured
cost of skipping this on a real ticket: two reviewers each re-running the full check
suite and independently re-deriving the same verification, across two rounds, cost more
combined tokens than the fix itself.

- **Don't re-run `lint`/`typecheck`/`build` locally.** CI's `build` job already runs
  `lint`, `typecheck`, `test`, and `build` on every push, and the orchestrator checks
  `gh pr checks` before hand-off — re-running all four locally in every review round
  duplicates a check that's already green. Running the test suite once to confirm the
  new/changed tests pass is fine; the other three aren't needed unless the fix round
  touched something CI wouldn't catch.
- **Trust the prior round's approved findings.** Diff the two commits and verify only
  what the fix round actually changed; don't re-derive earlier findings from scratch or
  re-read every context file as if starting fresh.
- **Don't duplicate verification across the two reviewers.** If a fix commit's message
  already reports a manual check (e.g. mutation-testing a claim, then reverting it), one
  reviewer reproducing it once is enough — `reviewer-code` and `reviewer-tests`
  shouldn't both independently redo the same experiment.
- **`reviewer-code` stays on code/design/scope-fidelity.** Spinning up a browser
  (Playwright or otherwise) for visual QA duplicates jsdom-level test coverage and CI at
  real cost (installing a browser binary, running a dev server) for little incremental
  signal — only do it if a specific finding genuinely can't be confirmed any other way.

## Division of responsibility

- `planner` and `plan-refiner` never write code.
- `reviewer-code` and `reviewer-tests` never edit code — findings only, each in its own
  file (`review-notes-code.md` / `review-notes-tests.md`).
- `fixer` applies fixes from review findings with fresh context, not `implementer` — this
  avoids anchoring on the original approach.
- Scope fidelity (does the diff actually satisfy `ticket.md`, not just "is the code good")
  is part of `reviewer-code`'s checklist, not a separate stage.

## What meta-auditor looks for

Run on demand via `/audit`, not part of the per-ticket loop. Looks across merged tickets
for: repeated review findings (same issue flagged across multiple tickets → add a rule
here instead of relying on every reviewer to catch it again), drift between what agents
actually did and what this file says they should do, and codebase conventions that
aren't written down anywhere.

This file is read fresh by every agent on every ticket — keep additions short and
distilled to "what to do." Full reasoning/evidence for each audit goes in its own file
under `tickets/_audits/<date>.md` instead (see `.claude/agents/meta-auditor.md` for the
exact split), which only gets read by someone deliberately digging into why a rule
exists, not by every agent every run.

## Audit log

One line per audit, pointing to the full write-up rather than inlining it:

- **2026-07-26**: First audit (single ticket's worth of history). Added the `superjson`/
  `Date` gap (Tech stack) and the `status.md` `done`-state clarification (Ticket state).
  Proposed and got human confirmation to tighten `reviewer-code.md` (already applied).
  Full findings and reasoning: `tickets/_audits/2026-07-26.md`.
- **2026-08-20**: Second audit, 17 merged pipeline tickets (first real cross-ticket
  pattern search). Added a new "Testing conventions" section (router-layer validation
  needs a router-level test, not just a service-level one; self-mutation-test new
  conditional branches before treating them as covered), the router filename convention
  (Tech stack), and a git-ref-hygiene note about stale local `main` (Branch and PR
  conventions). No drift found (iteration caps, `status.md` behavior, re-review scope,
  and ticket-state-commit conventions all holding). No agent-file edits proposed this
  round. Full findings and reasoning: `tickets/_audits/2026-08-20.md`.
