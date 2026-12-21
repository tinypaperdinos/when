# when

A capture-first note dump. Type a line, press enter, done — no inbox, no review step, no
required fields. `when` does the organizing afterwards: it extracts dates/deadlines,
people, and topics from what you wrote and groups your notes by itself.

> **Rescoped 2026-12-16.** `when` started as a simplified TickTick clone (tasks + events,
> calendar view, drag-and-drop). It's now deliberately smaller: the point is zero-friction
> capture, with structure derived from the text instead of entered by hand. The old
> task/event model and calendar page have been removed.

## Principles

- **You write, `when` structures.** Capturing a note is one input and enter. Anything that
  makes you sort, tag, or fill in fields before a note "counts" works against the point.
- **The text is the source of truth.** Everything extracted from a note is derived data
  that can be recomputed. Correcting a wrong extraction means editing the text, which
  re-parses it — there's no separate metadata form.
- **Isolated by default.** `when` must run fully locally with no outbound network calls,
  so it's usable for work notes that can't leave the machine. Anything that talks to the
  outside world (LLM enrichment, sync) is opt-in via config.

## MVP scope

- **Capture**: one always-focused input at the top of the main screen; enter saves.
- **Rule-based extraction** (always on, instant):
  - natural-language dates/deadlines — "tomorrow", "fri 14:00", "by the 20th"
  - `@person` — people
  - `#topic` — topics
- **Notes are checkable**: any note can be ticked off, none has to be.
- **Main view**: notes grouped by time — Overdue / Today / This week / Later / Undated.
  Undated notes not touched for a while sink into a collapsed "Older" section instead of
  piling up.
- **People and topic views**: filter by `@person` or `#topic` ("everything I wanted to
  discuss with B").

Explicitly out of the MVP: calendar view, notifications/reminders, global capture
hotkey, telling actionable notes apart from pure information.

## Later

- **LLM enrichment** (opt-in, never at capture time): a background stage that adds what
  rules can't — topic grouping for notes without markers, people mentioned without `@`,
  actionable vs. informational. Provider-agnostic, so it can be a local model or an
  approved enterprise provider for work use, and any provider for personal use.
- **Hosted personal instance** with auth, shareable across devices. Work and personal use
  are separate instances with separate databases, never one shared store.

## Stack

- Frontend: Vite + React + TypeScript, TanStack Router, TanStack Query (wired to the
  backend via tRPC), Tailwind
- Backend: Express + TypeScript + tRPC, business logic in OOP service classes
- Database: Prisma ORM, SQLite for now, with a migration path to Postgres later
- Date parsing: chrono-node

Full conventions — repo layout, data model, coding rules — are in
`.claude/AGENT_RULES.md`.

## Getting started

```
npm install
cp apps/server/.env.example apps/server/.env
npm run migrate -w apps/server
npm exec -w apps/server -- prisma db seed   # optional sample notes
npm run dev
```

Then open http://localhost:5173.

If your `apps/server/prisma/dev.db` predates the reset migration history, `migrate` will
report drift: delete `dev.db` (or run `npm exec -w apps/server -- prisma migrate reset`) once.

`npm run reextract -w apps/server [-- --time-zone <IANA zone>]` re-runs extraction (rules,
then enrichment) over all notes; stop the server first, since both write the same SQLite
file. Run it after changing `WHEN_ENRICHER` (including back to `none`) so stored
enrichment data matches the configured provider.

## Running it locally

`npm run dev` is for development. To keep `when` running on its own, outside the
devcontainer and editor, run it as a Docker Compose service on the host:

```
docker compose up -d --build
```

Then open http://localhost:3001. One container serves both the API and the built web
app. It applies pending migrations on start (`prisma migrate deploy`, which never drops
data) and restarts with Docker unless you stop it. The port is bound to `127.0.0.1`, so
only this machine can reach it.

- **Data** lives in the `when-data` volume (`/data/when.db` in the container), separate
  from the dev `dev.db`. `docker compose down` keeps it; `docker compose down -v` deletes it.
  Back it up with `docker compose cp when:/data/when.db ./when-backup.db`.
- **Update** after pulling changes: `docker compose up -d --build`.
- **Settings**: put them in a `.env` file next to `compose.yaml`, or in the shell:
  `WHEN_PORT` (host port, default 3001), `TZ` (fallback zone for relative dates when the
  browser doesn't send one, default UTC), `WHEN_ENRICHER` (default `none`).
- **Logs**: `docker compose logs -f when`.

Without Docker, the same build runs on Node 24:

```
npm ci && npm run build
export DATABASE_URL="file:/absolute/path/to/when.db"
npm run migrate:deploy -w apps/server
npm start
```

## How this gets built

Implementation runs through an agent pipeline: plan → refine → implement → review → fix
→ PR, driven by the `/ticket` skill (`.claude/skills/ticket/`) and the agent definitions
in `.claude/agents/`. The human's role is writing tickets and doing the final PR review —
see `.claude/AGENT_RULES.md` for the full pipeline conventions. Every ticket is a GitHub
issue, and its PR is the record of how it was built: the plan in the description, refiner
and review notes as comments, review findings as inline threads. Agents work in a
gitignored `.tickets/<slug>/` folder during a run, and a `pipeline:*` label on the issue
shows where it stands. The reasoning behind the pipeline rules is in `docs/audits/`.
