import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../db";
import { resetNotes } from "../test/db";
import { enricherReturning, TestEnricher } from "../test/test-enricher";
import { EnrichmentService } from "./enrichment-service";
import { NoteService } from "./note-service";
import { reextractAllNotes } from "./reextraction";

// A Wednesday, 10:00 local time.
const createdAt = new Date(2026, 11, 16, 10, 0);
const oldUpdatedAt = new Date(2020, 0, 1);

beforeEach(async () => {
  await resetNotes(db);
});

afterAll(async () => {
  await db.$disconnect();
});

function linkSummary(links: { name: string; source: string }[]) {
  return links.map(({ name, source }) => ({ name, source }));
}

describe("reextractAllNotes", () => {
  it("restores outdated rule data, applies enrichment and keeps updatedAt", async () => {
    const notes = new NoteService(db, { now: () => createdAt });
    const first = await notes.create("ask @B about #release tomorrow");
    const second = await notes.create("call Carol");
    await db.notePerson.deleteMany();
    await db.noteTopic.deleteMany();
    await db.note.updateMany({
      data: { dueDate: null, dueDateSource: null, updatedAt: oldUpdatedAt },
    });
    await db.note.update({
      where: { id: second.id },
      data: { dueDate: createdAt, dueDateSource: "rule", updatedAt: oldUpdatedAt },
    });
    const log = vi.fn();

    const summary = await reextractAllNotes(
      db,
      notes,
      new EnrichmentService(db, enricherReturning({ topics: ["calls"] }), log),
      { log },
    );

    expect(summary).toEqual({
      total: 2,
      failed: 0,
      outcomes: { applied: 2, missing: 0, stale: 0, invalid: 0 },
    });
    const views = await notes.list();
    const firstView = views.find((note) => note.id === first.id)!;
    const secondView = views.find((note) => note.id === second.id)!;
    expect(firstView).toMatchObject({
      dueDate: first.dueDate,
      dueDateSource: "rule",
      updatedAt: oldUpdatedAt,
    });
    expect(linkSummary(firstView.people)).toEqual([{ name: "B", source: "rule" }]);
    expect(linkSummary(firstView.topics)).toEqual([
      { name: "calls", source: "enrichment" },
      { name: "release", source: "rule" },
    ]);
    expect(secondView).toMatchObject({
      dueDate: null,
      dueDateSource: null,
      updatedAt: oldUpdatedAt,
    });
    expect(linkSummary(secondView.topics)).toEqual([{ name: "calls", source: "enrichment" }]);
    expect(log).not.toHaveBeenCalled();
  });

  it("continues past a note whose enrichment fails and reports it", async () => {
    const notes = new NoteService(db, { now: () => createdAt });
    const failing = await notes.create("boom");
    const other = await notes.create("call Carol");
    const log = vi.fn();
    const enricher = new TestEnricher(async (input) => {
      if (input.text === "boom") throw new Error("provider exploded");
      return { people: ["Carol"], topics: [], dueDate: null };
    });

    const summary = await reextractAllNotes(
      db,
      notes,
      new EnrichmentService(db, enricher, log),
      { log },
    );

    expect(summary).toEqual({
      total: 2,
      failed: 1,
      outcomes: { applied: 1, missing: 0, stale: 0, invalid: 0 },
    });
    expect(log).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith(
      `Re-extraction failed for note ${failing.id}`,
      expect.any(Error),
    );
    const otherView = (await notes.list()).find((note) => note.id === other.id)!;
    expect(linkSummary(otherView.people)).toEqual([{ name: "Carol", source: "enrichment" }]);
  });

  it("counts invalid enrichment results without failing the run", async () => {
    await new NoteService(db, { now: () => createdAt }).create("call Carol");
    const log = vi.fn();

    const summary = await reextractAllNotes(
      db,
      new NoteService(db),
      new EnrichmentService(db, new TestEnricher(async () => ({ people: [1] })), log),
      { log },
    );

    expect(summary).toEqual({
      total: 1,
      failed: 0,
      outcomes: { applied: 0, missing: 0, stale: 0, invalid: 1 },
    });
  });

  it("passes the time zone to both stages", async () => {
    // Thu 17 Dec 00:27 in Berlin, still Wed 16 Dec in UTC and New York.
    const capturedAt = new Date("2026-12-16T23:27:00Z");
    const notes = new NoteService(db, { now: () => capturedAt });
    const note = await notes.create("x today", "Europe/Berlin");
    expect(note.dueDate?.toISOString()).toBe("2026-12-17T11:00:00.000Z");
    const enricher = enricherReturning({});

    await reextractAllNotes(db, notes, new EnrichmentService(db, enricher, vi.fn()), {
      timeZone: "America/New_York",
      log: vi.fn(),
    });

    const stored = await db.note.findUniqueOrThrow({ where: { id: note.id } });
    expect(stored.dueDate?.toISOString()).toBe("2026-12-16T17:00:00.000Z");
    expect(enricher.calls.map((call) => call.timeZone)).toEqual(["America/New_York"]);
  });
});
