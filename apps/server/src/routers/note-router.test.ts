import { TRPCError } from "@trpc/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../db";
import { enrichmentScheduler } from "../enrichment/configured-enrichment";
import { noEnrichment } from "../enrichment/enricher";
import { createEnricher } from "../enrichment/enricher-config";
import { EnrichmentService } from "../services/enrichment-service";
import { appRouter } from "./app-router";

const caller = appRouter.createCaller({});

// A Wednesday, 10:00 local time. Only Date is faked so Prisma's timers keep working.
const now = new Date(2026, 11, 16, 10, 0);
// Thu 17 Dec 00:27 in Berlin, still Wed 16 Dec in UTC and New York.
const berlinPastMidnight = new Date("2026-12-16T23:27:00Z");

function serverLocalNoon(instant: Date) {
  return new Date(instant.getFullYear(), instant.getMonth(), instant.getDate(), 12, 0);
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  await db.notePerson.deleteMany();
  await db.noteTopic.deleteMany();
  await db.note.deleteMany();
  await db.person.deleteMany();
  await db.topic.deleteMany();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await db.$disconnect();
});

async function expectTrpcError(promise: Promise<unknown>, code: TRPCError["code"]) {
  await expect(promise).rejects.toSatisfy(
    (error) => error instanceof TRPCError && error.code === code,
  );
}

describe("notesRouter", () => {
  describe("create", () => {
    it("stores the issue's example text unchanged with its extracted data", async () => {
      const text = "Discuss topic A with @B tomorrow 14:00 #release";

      const note = await caller.notes.create({ text });

      expect(note).toEqual({
        id: expect.any(String),
        text,
        completedAt: null,
        createdAt: now,
        updatedAt: expect.any(Date),
        dueDate: new Date(2026, 11, 17, 14, 0),
        dueDateHasTime: true,
        dueDateSource: "rule",
        people: [{ id: expect.any(String), name: "B", source: "rule" }],
        topics: [{ id: expect.any(String), name: "release", source: "rule" }],
      });
      const stored = await db.note.findUniqueOrThrow({ where: { id: note.id } });
      expect(stored.text).toBe(text);
    });

    it("saves a note without markers or dates with empty derived data", async () => {
      const note = await caller.notes.create({ text: "Buy milk" });

      expect(note).toMatchObject({
        text: "Buy milk",
        dueDate: null,
        dueDateHasTime: false,
        dueDateSource: null,
        people: [],
        topics: [],
      });
    });

    it("preserves leading and trailing whitespace in valid text", async () => {
      const text = "  Buy milk @B \n";

      const note = await caller.notes.create({ text });

      expect(note.text).toBe(text);
      expect((await db.note.findUniqueOrThrow({ where: { id: note.id } })).text).toBe(text);
    });

    it.each(["", "   ", "\n\t"])("rejects blank text %j without saving", async (text) => {
      await expectTrpcError(caller.notes.create({ text }), "BAD_REQUEST");
      expect(await db.note.count()).toBe(0);
    });

    it("rejects missing text", async () => {
      await expectTrpcError(caller.notes.create({} as { text: string }), "BAD_REQUEST");
    });

    it("rejects non-string text", async () => {
      await expectTrpcError(
        caller.notes.create({ text: 42 } as unknown as { text: string }),
        "BAD_REQUEST",
      );
    });

    it("resolves relative dates in the requested timeZone", async () => {
      vi.setSystemTime(berlinPastMidnight);

      const note = await caller.notes.create({ text: "x today", timeZone: "Europe/Berlin" });

      expect(serverLocalNoon(berlinPastMidnight).toISOString()).not.toBe(
        "2026-12-17T11:00:00.000Z",
      );
      expect(note.dueDate?.toISOString()).toBe("2026-12-17T11:00:00.000Z");
      expect(note.dueDateHasTime).toBe(false);
    });

    it("accepts an unknown timeZone and resolves in the server's zone", async () => {
      vi.setSystemTime(berlinPastMidnight);

      const note = await caller.notes.create({ text: "x today", timeZone: "Not/A_Zone" });

      expect(note.dueDate).toEqual(serverLocalNoon(berlinPastMidnight));
    });

    it("accepts an omitted timeZone and resolves in the server's zone", async () => {
      vi.setSystemTime(berlinPastMidnight);

      const note = await caller.notes.create({ text: "x today" });

      expect(note.dueDate).toEqual(serverLocalNoon(berlinPastMidnight));
    });

    it.each([42, null])("rejects timeZone %j without saving", async (timeZone) => {
      await expectTrpcError(
        caller.notes.create({ text: "x today", timeZone } as unknown as { text: string }),
        "BAD_REQUEST",
      );
      expect(await db.note.count()).toBe(0);
    });

    it("links @b and @B (and #Release / #release) across notes to the same row", async () => {
      const first = await caller.notes.create({ text: "ask @B about #Release" });
      const second = await caller.notes.create({ text: "ping @b on #release" });

      expect(second.people).toEqual([{ id: first.people[0].id, name: "B", source: "rule" }]);
      expect(second.topics).toEqual([
        { id: first.topics[0].id, name: "Release", source: "rule" },
      ]);
      expect(await db.person.count()).toBe(1);
      expect(await db.topic.count()).toBe(1);
    });
    it("links composed and decomposed spellings of a name to the same row", async () => {
      const first = await caller.notes.create({ text: "ask @J\u00fcrgen about #\u00dcbergabe" });
      const second = await caller.notes.create({
        text: "ask @Ju\u0308rgen about #U\u0308bergabe",
      });

      expect(second.people).toEqual([first.people[0]]);
      expect(second.topics).toEqual([first.topics[0]]);
      expect(await db.person.count()).toBe(1);
      expect(await db.topic.count()).toBe(1);
    });
  });

  describe("update", () => {
    it("removes the person link when @B is removed from the text", async () => {
      const note = await caller.notes.create({
        text: "Discuss topic A with @B tomorrow 14:00 #release",
      });

      const updated = await caller.notes.update({
        id: note.id,
        text: "Discuss topic A tomorrow 14:00 #release",
      });

      expect(updated.people).toEqual([]);
      expect(updated.topics).toEqual([{ id: note.topics[0].id, name: "release", source: "rule" }]);
      expect(await db.notePerson.count()).toBe(0);
    });

    it("clears all due-date fields when the date is removed", async () => {
      const note = await caller.notes.create({ text: "call @B tomorrow 14:00" });

      const updated = await caller.notes.update({ id: note.id, text: "call @B" });

      expect(updated).toMatchObject({ dueDate: null, dueDateHasTime: false, dueDateSource: null });
    });

    it("re-derives a changed date phrase", async () => {
      const note = await caller.notes.create({ text: "call @B tomorrow 14:00" });

      const updated = await caller.notes.update({ id: note.id, text: "call @B fri" });

      expect(updated.dueDate).toEqual(new Date(2026, 11, 18, 12, 0));
      expect(updated.dueDateHasTime).toBe(false);
      expect(updated.dueDateSource).toBe("rule");
    });

    it("links newly added people/topics and keeps ones still in the text", async () => {
      const note = await caller.notes.create({ text: "ask @B #release" });

      const updated = await caller.notes.update({
        id: note.id,
        text: "ask @B and @Carol #release #ops",
      });

      expect(updated.people).toEqual([
        { id: note.people[0].id, name: "B", source: "rule" },
        { id: expect.any(String), name: "Carol", source: "rule" },
      ]);
      expect(updated.topics).toEqual([
        { id: expect.any(String), name: "ops", source: "rule" },
        { id: note.topics[0].id, name: "release", source: "rule" },
      ]);
    });

    it("links an edited-in @b to the existing @B row", async () => {
      const first = await caller.notes.create({ text: "ask @B" });
      const second = await caller.notes.create({ text: "plain note" });

      const updated = await caller.notes.update({ id: second.id, text: "ping @b" });

      expect(updated.people).toEqual([{ id: first.people[0].id, name: "B", source: "rule" }]);
      expect(await db.person.count()).toBe(1);
    });

    it("stores the new text verbatim", async () => {
      const note = await caller.notes.create({ text: "draft" });

      const updated = await caller.notes.update({ id: note.id, text: " final #done " });

      expect(updated.text).toBe(" final #done ");
    });

    it.each(["", "   ", "\n\t"])("rejects blank text %j and keeps the note", async (text) => {
      const note = await caller.notes.create({ text: "keep me @B" });

      await expectTrpcError(caller.notes.update({ id: note.id, text }), "BAD_REQUEST");
      expect((await db.note.findUniqueOrThrow({ where: { id: note.id } })).text).toBe(
        "keep me @B",
      );
    });

    it("rejects missing text", async () => {
      const note = await caller.notes.create({ text: "keep me" });

      await expectTrpcError(
        caller.notes.update({ id: note.id } as { id: string; text: string }),
        "BAD_REQUEST",
      );
    });

    it("rejects non-string text", async () => {
      const note = await caller.notes.create({ text: "keep me" });

      await expectTrpcError(
        caller.notes.update({ id: note.id, text: 42 } as unknown as { id: string; text: string }),
        "BAD_REQUEST",
      );
      expect((await db.note.findUniqueOrThrow({ where: { id: note.id } })).text).toBe("keep me");
    });

    it("re-resolves relative dates in the timeZone sent with the edit", async () => {
      vi.setSystemTime(berlinPastMidnight);
      const note = await caller.notes.create({ text: "x today", timeZone: "Europe/Berlin" });

      const updated = await caller.notes.update({
        id: note.id,
        text: "x today",
        timeZone: "America/New_York",
      });

      expect(updated.dueDate?.toISOString()).toBe("2026-12-16T17:00:00.000Z");
    });

    it("accepts an omitted timeZone and resolves in the server's zone", async () => {
      vi.setSystemTime(berlinPastMidnight);
      const note = await caller.notes.create({ text: "x today", timeZone: "Europe/Berlin" });

      const updated = await caller.notes.update({ id: note.id, text: "x today" });

      expect(updated.dueDate).toEqual(serverLocalNoon(berlinPastMidnight));
    });

    it.each([42, null])("rejects timeZone %j and keeps the note", async (timeZone) => {
      const note = await caller.notes.create({ text: "keep me today" });

      await expectTrpcError(
        caller.notes.update({ id: note.id, text: "x", timeZone } as unknown as {
          id: string;
          text: string;
        }),
        "BAD_REQUEST",
      );
      expect((await db.note.findUniqueOrThrow({ where: { id: note.id } })).text).toBe(
        "keep me today",
      );
    });

    it("rejects an empty id", async () => {
      await expectTrpcError(caller.notes.update({ id: "", text: "x" }), "BAD_REQUEST");
    });

    it("throws NOT_FOUND for an unknown id", async () => {
      await expectTrpcError(caller.notes.update({ id: "missing", text: "x" }), "NOT_FOUND");
    });
  });

  describe("setCompleted", () => {
    it("completes and reopens a note", async () => {
      const note = await caller.notes.create({ text: "ship it" });

      const completed = await caller.notes.setCompleted({ id: note.id, completed: true });
      expect(completed.completedAt).toEqual(now);

      const reopened = await caller.notes.setCompleted({ id: note.id, completed: false });
      expect(reopened.completedAt).toBeNull();
    });

    it("rejects an empty id", async () => {
      await expectTrpcError(
        caller.notes.setCompleted({ id: "", completed: true }),
        "BAD_REQUEST",
      );
    });

    it("rejects a non-boolean completed", async () => {
      const note = await caller.notes.create({ text: "ship it" });

      await expectTrpcError(
        caller.notes.setCompleted({
          id: note.id,
          completed: "true",
        } as unknown as { id: string; completed: boolean }),
        "BAD_REQUEST",
      );
    });

    it("throws NOT_FOUND for an unknown id", async () => {
      await expectTrpcError(
        caller.notes.setCompleted({ id: "missing", completed: true }),
        "NOT_FOUND",
      );
    });
  });

  describe("delete", () => {
    it("returns exactly { id } and removes the note", async () => {
      const note = await caller.notes.create({ text: "bye @B" });

      expect(await caller.notes.delete({ id: note.id })).toStrictEqual({ id: note.id });
      expect(await db.note.count()).toBe(0);
      expect(await db.person.count()).toBe(0);
    });

    it("rejects an empty id", async () => {
      await expectTrpcError(caller.notes.delete({ id: "" }), "BAD_REQUEST");
    });

    it("throws NOT_FOUND for an unknown id", async () => {
      await expectTrpcError(caller.notes.delete({ id: "missing" }), "NOT_FOUND");
    });
  });

  describe("list", () => {
    it("returns all notes with flattened people and topics", async () => {
      const note = await caller.notes.create({ text: "ask @B about #release" });

      expect(await caller.notes.list()).toEqual([note]);
    });

    it("returns notes whose @b / @B and #Release / #release share one id and name", async () => {
      await caller.notes.create({ text: "ask @B about #Release" });
      await caller.notes.create({ text: "ping @b on #release" });

      const [first, second] = await caller.notes.list();

      expect(first.people).toEqual(second.people);
      expect(first.people).toEqual([{ id: expect.any(String), name: "B", source: "rule" }]);
      expect(first.topics).toEqual(second.topics);
      expect(first.topics).toEqual([{ id: expect.any(String), name: "Release", source: "rule" }]);
    });
  });

  describe("enrichment", () => {
    // Router tests share one database; with a real scheduler, background jobs could
    // outlive their test.
    it("schedules nothing under the default config", () => {
      expect(enrichmentScheduler).toBe(noEnrichment);
    });

    it("makes no fetch call on the default path", async () => {
      const fetch = vi.fn(() => {
        throw new Error("unexpected network call");
      });
      vi.stubGlobal("fetch", fetch);

      const note = await caller.notes.create({ text: "ask @B about #release tomorrow" });
      const updated = await caller.notes.update({ id: note.id, text: "ask @B about #release" });
      const outcome = await new EnrichmentService(db, createEnricher(undefined)).enrich(note.id);

      expect(outcome).toBe("applied");
      const [stored] = await caller.notes.list();
      expect(stored).toEqual(updated);
      expect(stored.people.map((p) => p.source)).toEqual(["rule"]);
      expect(stored.topics.map((t) => t.source)).toEqual(["rule"]);
      expect(fetch).not.toHaveBeenCalled();
    });
  });
});
