import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../db";
import type { EnrichmentResult } from "../enrichment/enricher";
import { noEnrichment } from "../enrichment/enricher";
import { NoneEnricher } from "../enrichment/none-enricher";
import { resetNotes } from "../test/db";
import { deferred, enricherReturning, TestEnricher } from "../test/test-enricher";
import { EnrichmentService, schedulerFor } from "./enrichment-service";
import { NoteService } from "./note-service";

// A Wednesday, 10:00 local time.
const createdAt = new Date(2026, 11, 16, 10, 0);
const enrichedDate = new Date(2026, 11, 24, 9, 30);
const oldUpdatedAt = new Date(2020, 0, 1);

// Every service that schedules jobs is tracked so afterEach can wait for them before the
// next test resets the shared database.
const services: EnrichmentService[] = [];
let logError: ReturnType<typeof vi.fn<(message: string, error: unknown) => void>>;

function enrichmentService(enricher: TestEnricher | NoneEnricher) {
  const service = new EnrichmentService(db, enricher, logError);
  services.push(service);
  return service;
}

function viewOf(id: string) {
  return new NoteService(db).list().then((notes) => notes.find((note) => note.id === id)!);
}

function linkSummary(links: { name: string; source: string }[]) {
  return links.map(({ name, source }) => ({ name, source }));
}

beforeEach(async () => {
  logError = vi.fn();
  await resetNotes(db);
});

afterEach(async () => {
  await Promise.all(services.splice(0).map((service) => service.whenIdle()));
});

afterAll(async () => {
  await db.$disconnect();
});

describe("EnrichmentService", () => {
  describe("merge with rule-stage data", () => {
    it("stores enrichment results with enrichment provenance and leaves rule data untouched", async () => {
      const service = enrichmentService(
        enricherReturning({
          people: ["Carol"],
          topics: ["budget"],
          dueDate: { date: enrichedDate, hasTime: true },
        }),
      );
      const note = await new NoteService(db, { now: () => createdAt }).create(
        "Discuss with @B tomorrow 14:00 #release",
      );

      await expect(service.enrich(note.id)).resolves.toBe("applied");

      const view = await viewOf(note.id);
      expect(linkSummary(view.people)).toEqual([
        { name: "B", source: "rule" },
        { name: "Carol", source: "enrichment" },
      ]);
      expect(linkSummary(view.topics)).toEqual([
        { name: "budget", source: "enrichment" },
        { name: "release", source: "rule" },
      ]);
      expect(view.dueDate).toEqual(new Date(2026, 11, 17, 14, 0));
      expect(view.dueDateHasTime).toBe(true);
      expect(view.dueDateSource).toBe("rule");
    });

    it("keeps a single rule link when enrichment returns the same name in another case", async () => {
      const service = enrichmentService(enricherReturning({ people: ["b"], topics: ["RELEASE"] }));
      const note = await new NoteService(db, { now: () => createdAt }).create(
        "ask @B about #release",
      );

      await expect(service.enrich(note.id)).resolves.toBe("applied");

      const view = await viewOf(note.id);
      expect(view.people).toEqual(note.people);
      expect(view.topics).toEqual(note.topics);
      expect(await db.person.count()).toBe(1);
      expect(await db.topic.count()).toBe(1);
    });

    it("stores the enrichment due date when the rule stage found none", async () => {
      const service = enrichmentService(
        enricherReturning({ dueDate: { date: enrichedDate, hasTime: true } }),
      );
      const note = await new NoteService(db, { now: () => createdAt }).create("call Carol");

      await service.enrich(note.id);

      const view = await viewOf(note.id);
      expect(view.dueDate).toEqual(enrichedDate);
      expect(view.dueDateHasTime).toBe(true);
      expect(view.dueDateSource).toBe("enrichment");
    });

    it("trims, drops blank and dedupes names case-insensitively", async () => {
      const service = enrichmentService(
        enricherReturning({ people: ["  Carol ", "", "carol", "   "], topics: [" x", "X "] }),
      );
      const note = await new NoteService(db, { now: () => createdAt }).create("call Carol");

      await service.enrich(note.id);

      const view = await viewOf(note.id);
      expect(linkSummary(view.people)).toEqual([{ name: "Carol", source: "enrichment" }]);
      expect(linkSummary(view.topics)).toEqual([{ name: "x", source: "enrichment" }]);
    });

    it("passes the note text, createdAt and the resolved time zone to the enricher", async () => {
      const enricher = enricherReturning({});
      const service = enrichmentService(enricher);
      const note = await new NoteService(db, { now: () => createdAt }).create("call Carol");

      await service.enrich(note.id, "Europe/Berlin");
      await service.enrich(note.id, "Not/A_Zone");

      expect(enricher.calls).toEqual([
        { text: "call Carol", createdAt, timeZone: "Europe/Berlin" },
        { text: "call Carol", createdAt, timeZone: "UTC" },
      ]);
    });
  });

  describe("re-enrichment", () => {
    it("replaces the previous result and prunes people/topics no note links any more", async () => {
      let result: Partial<EnrichmentResult> = {
        people: ["Carol"],
        topics: ["budget"],
        dueDate: { date: enrichedDate, hasTime: false },
      };
      const service = enrichmentService(
        new TestEnricher(async () => ({ people: [], topics: [], dueDate: null, ...result })),
      );
      const note = await new NoteService(db, { now: () => createdAt }).create("call @B");
      await service.enrich(note.id);

      result = { people: ["Dave"] };
      await service.enrich(note.id);

      const view = await viewOf(note.id);
      expect(linkSummary(view.people)).toEqual([
        { name: "B", source: "rule" },
        { name: "Dave", source: "enrichment" },
      ]);
      expect(view.topics).toEqual([]);
      expect(view.dueDate).toBeNull();
      expect(view.dueDateHasTime).toBe(false);
      expect(view.dueDateSource).toBeNull();
      expect((await db.person.findMany()).map((p) => p.name).sort()).toEqual(["B", "Dave"]);
      expect(await db.topic.count()).toBe(0);
    });

    it("with the none provider, clears enrichment data a previous provider stored", async () => {
      const note = await new NoteService(db, { now: () => createdAt }).create("call @B");
      await enrichmentService(
        enricherReturning({
          people: ["Carol"],
          topics: ["budget"],
          dueDate: { date: enrichedDate, hasTime: false },
        }),
      ).enrich(note.id);

      await expect(enrichmentService(new NoneEnricher()).enrich(note.id)).resolves.toBe(
        "applied",
      );

      const view = await viewOf(note.id);
      expect(linkSummary(view.people)).toEqual([{ name: "B", source: "rule" }]);
      expect(view.topics).toEqual([]);
      expect(view.dueDateSource).toBeNull();
    });
  });

  describe("updatedAt", () => {
    it("is not bumped by an applied enrichment that sets a due date", async () => {
      const service = enrichmentService(
        enricherReturning({ people: ["Carol"], dueDate: { date: enrichedDate, hasTime: true } }),
      );
      const note = await new NoteService(db, { now: () => createdAt }).create("call Carol");
      await db.note.update({ where: { id: note.id }, data: { updatedAt: oldUpdatedAt } });

      await expect(service.enrich(note.id)).resolves.toBe("applied");

      const stored = await db.note.findUniqueOrThrow({ where: { id: note.id } });
      expect(stored.dueDateSource).toBe("enrichment");
      expect(stored.updatedAt).toEqual(oldUpdatedAt);
    });
  });

  describe("failures", () => {
    const text = "secret plan with @B";
    const failingEnrichers: [string, () => Promise<unknown>][] = [
      [
        "throws synchronously",
        () => {
          throw new Error("provider exploded");
        },
      ],
      ["rejects", () => Promise.reject(new Error("provider unavailable"))],
    ];
    const invalidResults: [string, unknown, { path: (string | number)[]; code: string }[]][] = [
      [
        "a non-string person",
        { people: [42], topics: [], dueDate: null },
        [{ path: ["people", 0], code: "invalid_type" }],
      ],
      [
        "an Invalid Date",
        { people: [], topics: [], dueDate: { date: new Date(NaN), hasTime: false } },
        [{ path: ["dueDate", "date"], code: "invalid_type" }],
      ],
      [
        "distinctive values next to an invalid one",
        { people: [7], topics: ["SECRET-T"], dueDate: null },
        [{ path: ["people", 0], code: "invalid_type" }],
      ],
      ["no result", undefined, [{ path: [], code: "invalid_type" }]],
    ];

    async function expectNothingEnriched(id: string) {
      expect(await db.notePerson.count({ where: { source: "enrichment" } })).toBe(0);
      expect(await db.noteTopic.count({ where: { source: "enrichment" } })).toBe(0);
      const stored = await db.note.findUniqueOrThrow({ where: { id } });
      expect(stored.dueDateSource).toBeNull();
    }

    function expectLogFreeOfNoteContent() {
      const logged = JSON.stringify(logError.mock.calls);
      expect(logged).not.toContain("secret plan");
      expect(logged).not.toContain("SECRET-T");
    }

    describe.each(["create", "update"] as const)("on %s", (mutation) => {
      async function runMutation(service: EnrichmentService) {
        const notes = new NoteService(db, { now: () => createdAt, enrichment: service });
        const note =
          mutation === "create"
            ? await notes.create(text)
            : await notes.update((await new NoteService(db).create("draft")).id, text);
        expect(linkSummary(note.people)).toEqual([{ name: "B", source: "rule" }]);
        await service.whenIdle();
        return note;
      }

      it.each(failingEnrichers)(
        "resolves and logs the note id when the enricher %s",
        async (_label, respond) => {
          const note = await runMutation(enrichmentService(new TestEnricher(respond)));

          expect(await db.note.findUniqueOrThrow({ where: { id: note.id } })).toMatchObject({
            text,
          });
          expect(logError).toHaveBeenCalledOnce();
          expect(logError).toHaveBeenCalledWith(
            `Enrichment failed for note ${note.id}`,
            expect.any(Error),
          );
          expectLogFreeOfNoteContent();
          await expectNothingEnriched(note.id);
        },
      );

      it.each(invalidResults)(
        "resolves and logs only issue paths/codes for %s",
        async (_label, result, issues) => {
          const note = await runMutation(enrichmentService(new TestEnricher(async () => result)));

          expect(logError).toHaveBeenCalledOnce();
          expect(logError).toHaveBeenCalledWith(
            `Enrichment result invalid for note ${note.id}`,
            issues,
          );
          expectLogFreeOfNoteContent();
          await expectNothingEnriched(note.id);
        },
      );
    });

    it("returns invalid from the awaited path without writing", async () => {
      const service = enrichmentService(new TestEnricher(async () => ({ people: "Carol" })));
      const note = await new NoteService(db, { now: () => createdAt }).create(text);

      await expect(service.enrich(note.id)).resolves.toBe("invalid");
      await expectNothingEnriched(note.id);
    });
  });

  describe("scheduling", () => {
    it("does not hold up create, and applies the result once the enricher settles", async () => {
      const pending = deferred<EnrichmentResult>();
      const service = enrichmentService(new TestEnricher(() => pending.promise));
      try {
        const notes = new NoteService(db, { now: () => createdAt, enrichment: service });
        const note = await notes.create("call Carol");

        expect(note.people).toEqual([]);
        pending.resolve({ people: ["Carol"], topics: [], dueDate: null });
        await service.whenIdle();

        expect(linkSummary((await viewOf(note.id)).people)).toEqual([
          { name: "Carol", source: "enrichment" },
        ]);
      } finally {
        pending.resolve({ people: [], topics: [], dueDate: null });
      }
    });

    it("whenIdle also waits for jobs scheduled while it waits", async () => {
      const first = deferred<EnrichmentResult>();
      const second = deferred<EnrichmentResult>();
      let calls = 0;
      const service = enrichmentService(
        new TestEnricher(() => (++calls === 1 ? first.promise : second.promise)),
      );
      const note = await new NoteService(db, { now: () => createdAt }).create("call Carol");
      try {
        service.schedule(note.id);
        const idle = service.whenIdle();
        service.schedule(note.id);
        first.resolve({ people: ["Carol"], topics: [], dueDate: null });
        await vi.waitFor(async () => expect((await viewOf(note.id)).people).toHaveLength(1));
        second.resolve({ people: ["Dave"], topics: [], dueDate: null });
        await idle;

        expect(linkSummary((await viewOf(note.id)).people)).toEqual([
          { name: "Dave", source: "enrichment" },
        ]);
      } finally {
        first.resolve({ people: [], topics: [], dueDate: null });
        second.resolve({ people: [], topics: [], dueDate: null });
      }
    });

    it.each([
      ["the enricher fails", new Error("provider unavailable")],
      ["the result is invalid", { people: [42] }],
    ])("contains a throwing logger when %s", async (_label, outcome) => {
      const unhandled = vi.fn();
      process.on("unhandledRejection", unhandled);
      try {
        logError.mockImplementation(() => {
          throw new Error("logger broken");
        });
        const service = enrichmentService(
          new TestEnricher(() =>
            outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome),
          ),
        );
        const note = await new NoteService(db, { now: () => createdAt }).create("call Carol");

        // No whenIdle() before the job settles: it would attach a handler to the job and
        // mask the unhandled rejection this test looks for.
        service.schedule(note.id);
        await vi.waitFor(() => expect(logError).toHaveBeenCalled());
        await new Promise((resolve) => setTimeout(resolve, 10));

        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        process.off("unhandledRejection", unhandled);
      }
    });
  });

  describe("concurrent edits and deletes", () => {
    it("discards a result whose note text changed while the enricher ran", async () => {
      const firstResult = deferred<EnrichmentResult>();
      const enricher = new TestEnricher((input) =>
        input.text === "v1 call Carol"
          ? firstResult.promise
          : Promise.resolve({ people: ["Second"], topics: [], dueDate: null }),
      );
      const service = enrichmentService(enricher);
      const note = await new NoteService(db, { now: () => createdAt }).create("v1 call Carol");
      try {
        const firstJob = service.enrich(note.id);
        await vi.waitFor(() => expect(enricher.calls).toHaveLength(1));
        await new NoteService(db).update(note.id, "v2 call Carol");
        await expect(service.enrich(note.id)).resolves.toBe("applied");

        firstResult.resolve({ people: ["First"], topics: ["first"], dueDate: null });
        await expect(firstJob).resolves.toBe("stale");

        const view = await viewOf(note.id);
        expect(linkSummary(view.people)).toEqual([{ name: "Second", source: "enrichment" }]);
        expect(view.topics).toEqual([]);
      } finally {
        firstResult.resolve({ people: [], topics: [], dueDate: null });
      }
    });

    it("writes nothing when the note was deleted while the enricher ran", async () => {
      const pending = deferred<EnrichmentResult>();
      const enricher = new TestEnricher(() => pending.promise);
      const service = enrichmentService(enricher);
      const note = await new NoteService(db, { now: () => createdAt }).create("call Carol");
      try {
        const job = service.enrich(note.id);
        await vi.waitFor(() => expect(enricher.calls).toHaveLength(1));
        await new NoteService(db).delete(note.id);

        pending.resolve({ people: ["Carol"], topics: ["budget"], dueDate: null });
        await expect(job).resolves.toBe("missing");

        expect(await db.person.count()).toBe(0);
        expect(await db.topic.count()).toBe(0);
        expect(await db.notePerson.count()).toBe(0);
        expect(logError).not.toHaveBeenCalled();
      } finally {
        pending.resolve({ people: [], topics: [], dueDate: null });
      }
    });

    it("returns missing without calling the enricher for an unknown note", async () => {
      const enricher = enricherReturning({ people: ["Carol"] });

      await expect(enrichmentService(enricher).enrich("no-such-note")).resolves.toBe("missing");
      expect(enricher.calls).toEqual([]);
    });

    it("logs nothing when a scheduled job finds its note deleted", async () => {
      const service = enrichmentService(enricherReturning({ people: ["Carol"] }));
      const note = await new NoteService(db, { now: () => createdAt }).create("call Carol");
      await new NoteService(db).delete(note.id);

      service.schedule(note.id);
      await service.whenIdle();

      expect(logError).not.toHaveBeenCalled();
      expect(await db.person.count()).toBe(0);
    });
  });
});

describe("schedulerFor", () => {
  it("schedules nothing for the none provider", () => {
    const service = new EnrichmentService(db, new NoneEnricher());

    expect(schedulerFor(new NoneEnricher(), service)).toBe(noEnrichment);
  });

  it("schedules through the service for any other provider", () => {
    const enricher = enricherReturning({});
    const service = new EnrichmentService(db, enricher);

    expect(schedulerFor(enricher, service)).toBe(service);
  });
});
