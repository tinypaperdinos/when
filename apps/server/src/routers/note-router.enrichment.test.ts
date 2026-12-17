import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../db";
import { resetNotes } from "../test/test-enricher";
import { appRouter } from "./app-router";

// A scheduler distinct from NoteService's default, so the test proves the router passes it.
const { schedule } = vi.hoisted(() => ({ schedule: vi.fn() }));
vi.mock("../enrichment/configured-enrichment", () => ({
  enrichmentScheduler: { schedule },
}));

const caller = appRouter.createCaller({});

beforeEach(async () => {
  schedule.mockClear();
  await resetNotes(db);
});

afterAll(async () => {
  await db.$disconnect();
});

describe("notesRouter enrichment wiring", () => {
  it("schedules enrichment for create and update with the request time zone", async () => {
    const note = await caller.notes.create({ text: "call Carol", timeZone: "Europe/Berlin" });
    await caller.notes.update({ id: note.id, text: "call Carol later" });
    await caller.notes.setCompleted({ id: note.id, completed: true });
    await caller.notes.delete({ id: note.id });

    expect(schedule.mock.calls).toEqual([
      [note.id, "Europe/Berlin"],
      [note.id, undefined],
    ]);
  });
});
