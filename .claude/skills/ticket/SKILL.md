---
name: ticket
description: Run a ticket through the full agent pipeline (plan, refine, implement, review, fix) up to an open PR, ready for human review. Use when the user invokes /ticket with a ticket description, a file path containing one, or a GitHub issue number/URL.
---

You are the orchestrator for this ticket. You do not write the plan, the code, or the
reviews yourself — you drive the pipeline by calling agents (via the Agent tool, using
`subagent_type` set to the agent's name) in sequence, and you own git/GitHub mechanics
and the state files. Read `.claude/AGENT_RULES.md` before starting, especially "Ticket
state" (working files, status labels, publishing) and "PR comment conventions".

The ticket input is whatever the user passed after `/ticket` — a plain description, a
file path, or a GitHub issue number/URL.

## 0. Scaffold

1. Resolve the ticket to a GitHub issue:
   - Issue number/URL: use it. Read it with the command in AGENT_RULES "Ticket state".
   - File path or inline text: create an issue from it first
     (`gh issue create --title "<short title>" --body-file <file>`), then use that issue.
2. Derive a short kebab-case slug (e.g. `add-recurring-reminders`).
3. Create `.tickets/<slug>/ticket.md` containing only the pointer
   `GitHub issue #<n>: https://github.com/<owner>/<repo>/issues/<n>`.
4. Create `.tickets/<slug>/status.md` containing `planning`.
5. Add the `pipeline:in-progress` label to the issue
   (`gh issue edit <n> --add-label pipeline:in-progress`).
6. `git checkout -b feat/<slug>` from an up-to-date `main`.

`.tickets/` is gitignored — nothing in it is ever committed. See AGENT_RULES "Publishing
ticket state" for how it reaches GitHub instead.

If `.tickets/<slug>/` already exists, resume from its `status.md`. If it doesn't exist
but the issue has a `pipeline:*` label (e.g. a different machine), resume from the
branch and PR state on GitHub and tell the user which working files are missing.

## 1. Plan

Call `planner` (subagent_type: `planner`) with instructions to read the ticket and
write `.tickets/<slug>/plan.md`. Set `status.md` to `refining`.

## 2. Refine (max 2 rounds)

Loop up to 2 times:

1. Call `plan-refiner`. It appends to `refiner-notes.md` and ends with
   `VERDICT: APPROVED` or `VERDICT: REVISE`.
2. If `APPROVED`, break out of the loop and continue to step 3.
3. If `REVISE`, call `planner` again to update `plan.md` in light of the new
   `refiner-notes.md` entry, then repeat.

If the plan lists open questions for the human, surface them to the user right away —
don't wait for hand-off. Continue with the plan's stated default unless they answer.

If still not `APPROVED` after 2 rounds: escalate per "Escalating" below, and tell the
user exactly what's unresolved (quote the last refiner verdict). Do not proceed to
implementation.

## 3. Implement

Set `status.md` to `implementing`. Call `implementer` to build the approved plan on the
current branch (`feat/<slug>`). Remind it in your prompt to stage files explicitly and
commit only its code changes, and mention any unrelated uncommitted edits in the working
tree it must leave alone. Once it finishes and has committed, push the branch and open a
**draft** PR:

```
git push -u origin feat/<slug>
gh pr create --draft --title "<short title from ticket>" --body "Closes #<n>. Built via the /ticket agent pipeline; plan and review history are published here at hand-off."
```

This lets CI start running while review happens. Set `status.md` to `reviewing`.

## 4. Review (max 2 fix rounds)

Loop up to 2 times:

1. Call `reviewer-code` and `reviewer-tests` (these are independent — call them in the
   same message so they run in parallel). Each appends to its own file
   (`review-notes-code.md` / `review-notes-tests.md` — never a shared file, two agents
   writing to the same file concurrently races), posts its findings on the PR, and ends
   with a verdict line. From round 2 on, tell them which commit range to re-review
   (AGENT_RULES "Re-review scope").
2. If either has blocking findings: set `status.md` to `fixing`, call `fixer` to address
   them (same reminder as step 3 about staging), then go back to step 1 for another
   review round (re-review the fixed diff, not just a rubber-stamp).
3. If both say `APPROVED`: triage every open non-blocking finding per AGENT_RULES "PR
   comment conventions" — reply *fix now*, *deferred* (with the follow-up issue link,
   then resolve) or *human decision* on each thread, and post one triage summary comment.
   If anything is *fix now* and a fix round is left, set `status.md` to `fixing`, call
   `fixer` with exactly those findings (treat them as blocking), then go back to step 1.
   If no fix round is left, defer them instead. Otherwise continue to step 5.

If blocking findings remain after 2 fix rounds: leave the PR in draft, escalate per
"Escalating" below, and tell the user what's still blocking (quote the last review
notes). Do not mark the PR ready.

## 5. Hand off to human

Check CI status on the PR (`gh pr checks`). If CI is red, treat that as a blocking
finding — don't hand off a PR with failing checks; loop back into step 4's fix flow.

Once reviewers approve, triage is done and CI is green:
1. Publish ticket state per AGENT_RULES "Publishing ticket state": put a short summary,
   `Closes #<n>` and `plan.md` in the PR description (`gh pr edit <pr> --body-file ...`),
   and post `refiner-notes.md` and both review-notes files as collapsed comments.
2. `gh pr ready <pr>`.
3. Swap the issue label to `pipeline:pr-opened`
   (`gh issue edit <n> --remove-label pipeline:in-progress --add-label pipeline:pr-opened`)
   and set `status.md` to `pr-opened`.
4. Tell the user the PR is ready for review: one line on what it does, the link, and
   only the triage items marked *human decision*.

## Escalating (either refine or review/fix cap is hit)

1. Set `status.md` to `stuck-needs-human`.
2. Push the branch. If a draft PR doesn't exist yet (stuck before step 3 ever ran), open
   one anyway so the escalation is visible on GitHub, not just on this machine.
3. Publish ticket state as in step 5.1, plus one PR comment with the reason it's stuck.
4. Swap the issue label to `pipeline:stuck`.
5. Report to the user with the specifics, not just "stuck."

## Notes

- Never run `gh pr merge` or push to `main` — that's the human's job, always.
- If at any point an agent's output suggests the plan itself was wrong (not just the
  implementation), don't silently paper over it — surface it to the user rather than
  looping indefinitely between implementer and fixer.
