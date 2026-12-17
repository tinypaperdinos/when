import type { PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "../db";
import { NoteService } from "./note-service";

// A Wednesday, 10:00 local time.
const createdAt = new Date(2026, 11, 16, 10, 0);

function clockAt(initial: Date) {
  let current = initial;
  return {
    now: () => current,
    set: (next: Date) => {
      current = next;
    },
  };
}

beforeEach(async () => {
  await db.notePerson.deleteMany();
  await db.noteTopic.deleteMany();
  await db.note.deleteMany();
  await db.person.deleteMany();
  await db.topic.deleteMany();
});

afterAll(async () => {
  await db.$disconnect();
});

describe("NoteService", () => {
  describe("create", () => {
    it("stores the injected clock as createdAt and resolves relative dates against it", async () => {
      const service = new NoteService(db, () => createdAt);

      const note = await service.create("Discuss topic A with @B tomorrow 14:00 #release");

      expect(note.createdAt).toEqual(createdAt);
      expect(note.dueDate).toEqual(new Date(2026, 11, 17, 14, 0));
      expect(note.dueDateHasTime).toBe(true);
      expect(note.dueDateSource).toBe("rule");
      const stored = await db.note.findUniqueOrThrow({ where: { id: note.id } });
      expect(stored.createdAt).toEqual(createdAt);
      expect(stored.dueDate).toEqual(new Date(2026, 11, 17, 14, 0));
    });

    it("stores a date-only phrase without a time", async () => {
      const note = await new NoteService(db, () => createdAt).create("pay rent fri");

      expect(note.dueDate).toEqual(new Date(2026, 11, 18, 12, 0));
      expect(note.dueDateHasTime).toBe(false);
      expect(note.dueDateSource).toBe("rule");
    });

    it("stores a relative date-only phrase at local noon, not at the capture time", async () => {
      const capturedAt = new Date(2026, 11, 16, 9, 0);
      const note = await new NoteService(db, () => capturedAt).create("call @B tomorrow");

      expect(note.dueDate).toEqual(new Date(2026, 11, 17, 12, 0));
      expect(note.dueDateHasTime).toBe(false);
    });

    it("leaves dueDateSource null when no date is found", async () => {
      const note = await new NoteService(db, () => createdAt).create("Buy milk @B");

      expect(note.dueDate).toBeNull();
      expect(note.dueDateHasTime).toBe(false);
      expect(note.dueDateSource).toBeNull();
    });

    it("returns people and topics ordered by name, case-insensitively", async () => {
      const note = await new NoteService(db, () => createdAt).create(
        "@carol @Bob @alice #zeta #Alpha #beta",
      );

      expect(note.people.map((p) => p.name)).toEqual(["alice", "Bob", "carol"]);
      expect(note.topics.map((t) => t.name)).toEqual(["Alpha", "beta", "zeta"]);
    });
  });

  describe("update", () => {
    it("resolves relative dates against createdAt, not the clock at update time", async () => {
      const clock = clockAt(createdAt);
      const service = new NoteService(db, clock.now);
      const note = await service.create("call @B");

      clock.set(new Date(2026, 11, 20, 10, 0));
      const updated = await service.update(note.id, "call @B tomorrow 9:00");

      expect(updated.dueDate).toEqual(new Date(2026, 11, 17, 9, 0));
      expect(updated.createdAt).toEqual(createdAt);
    });

    it("re-extracts identical text to the same derived data", async () => {
      const clock = clockAt(createdAt);
      const service = new NoteService(db, clock.now);
      const text = "Discuss with @B tomorrow 14:00 #release";
      const note = await service.create(text);

      clock.set(new Date(2026, 11, 22, 10, 0));
      const updated = await service.update(note.id, text);

      expect(updated.dueDate).toEqual(note.dueDate);
      expect(updated.dueDateHasTime).toBe(note.dueDateHasTime);
      expect(updated.dueDateSource).toBe(note.dueDateSource);
      expect(updated.people).toEqual(note.people);
      expect(updated.topics).toEqual(note.topics);
    });

    it("prunes a person and topic no other note references", async () => {
      const service = new NoteService(db, () => createdAt);
      const note = await service.create("ask @B about #release");

      await service.update(note.id, "ask about it");

      expect(await db.person.count()).toBe(0);
      expect(await db.topic.count()).toBe(0);
    });

    it("keeps a person and topic still referenced by another note", async () => {
      const service = new NoteService(db, () => createdAt);
      const note = await service.create("ask @B about #release");
      const other = await service.create("@b reviews #Release");

      await service.update(note.id, "ask about it");

      const people = await db.person.findMany();
      const topics = await db.topic.findMany();
      expect(people).toEqual([expect.objectContaining({ id: other.people[0].id, name: "B" })]);
      expect(topics).toEqual([
        expect.objectContaining({ id: other.topics[0].id, name: "release" }),
      ]);
    });
  });

  describe("timezone of the request", () => {
    // Thu 17 Dec 00:27 in Berlin, still Wed 16 Dec in UTC and New York.
    const capturedAt = new Date("2026-12-16T23:27:00Z");

    it("create resolves 'today' in the requested zone and stores it as a UTC instant", async () => {
      const note = await new NoteService(db, () => capturedAt).create(
        "x today",
        "Europe/Berlin",
      );

      const serverLocalNoon = new Date(capturedAt);
      serverLocalNoon.setHours(12, 0, 0, 0);
      expect(serverLocalNoon.toISOString()).not.toBe("2026-12-17T11:00:00.000Z");
      expect(note.dueDate?.toISOString()).toBe("2026-12-17T11:00:00.000Z");
      expect(note.dueDateHasTime).toBe(false);
      const stored = await db.note.findUniqueOrThrow({ where: { id: note.id } });
      expect(stored.dueDate?.toISOString()).toBe("2026-12-17T11:00:00.000Z");
    });

    it("update re-extracts against createdAt, not the edit time", async () => {
      const clock = clockAt(capturedAt);
      const service = new NoteService(db, clock.now);
      const note = await service.create("x", "Europe/Berlin");

      clock.set(new Date("2026-12-18T23:27:00Z"));
      const updated = await service.update(note.id, "x today", "Europe/Berlin");

      expect(updated.dueDate?.toISOString()).toBe("2026-12-17T11:00:00.000Z");
    });

    // The zone is not stored on the note, so an edit from another zone re-resolves
    // relative dates there.
    it("update resolves in the zone sent with the edit", async () => {
      const service = new NoteService(db, () => capturedAt);
      const note = await service.create("x today", "Europe/Berlin");

      const updated = await service.update(note.id, "x today", "America/New_York");

      expect(updated.dueDate?.toISOString()).toBe("2026-12-16T17:00:00.000Z");
      const stored = await db.note.findUniqueOrThrow({ where: { id: note.id } });
      expect(stored.dueDate?.toISOString()).toBe("2026-12-16T17:00:00.000Z");
    });

    it.each([undefined, "Not/A_Zone"])(
      "falls back to the server zone for %j on create and update",
      async (timeZone) => {
        const service = new NoteService(db, () => createdAt);
        const note = await service.create("x tomorrow", timeZone);
        const updated = await service.update(note.id, "x tomorrow 9:00", timeZone);

        expect(note.dueDate).toEqual(new Date(2026, 11, 17, 12, 0));
        expect(updated.dueDate).toEqual(new Date(2026, 11, 17, 9, 0));
      },
    );
  });

  describe("setCompleted", () => {
    it("sets completedAt from the clock and keeps it when completed again", async () => {
      const clock = clockAt(createdAt);
      const service = new NoteService(db, clock.now);
      const note = await service.create("ship it @B tomorrow #release");

      const completedAt = new Date(2026, 11, 17, 8, 0);
      clock.set(completedAt);
      const completed = await service.setCompleted(note.id, true);
      expect(completed.completedAt).toEqual(completedAt);

      clock.set(new Date(2026, 11, 18, 8, 0));
      const again = await service.setCompleted(note.id, true);
      expect(again.completedAt).toEqual(completedAt);
    });

    it("clears completedAt and leaves text and derived data untouched", async () => {
      const service = new NoteService(db, () => createdAt);
      const note = await service.create("ship it @B tomorrow #release");
      await service.setCompleted(note.id, true);

      const reopened = await service.setCompleted(note.id, false);

      expect(reopened.completedAt).toBeNull();
      expect(reopened).toEqual({ ...note, completedAt: null, updatedAt: reopened.updatedAt });
    });
  });

  describe.each([true, false])("setCompleted(%s) racing a delete", (completed) => {
    it("reports NOT_FOUND when the note is deleted right after the service's first query", async () => {
      const note = await new NoteService(db, () => createdAt).create("ship it @B");
      let deleted = false;
      const racingDb = db.$extends({
        query: {
          note: {
            async $allOperations({ args, query }) {
              const result = await query(args);
              if (!deleted) {
                deleted = true;
                await db.note.delete({ where: { id: note.id } });
              }
              return result;
            },
          },
        },
      }) as unknown as PrismaClient;

      await expect(
        new NoteService(racingDb, () => createdAt).setCompleted(note.id, completed),
      ).rejects.toSatisfy((error) => error instanceof TRPCError && error.code === "NOT_FOUND");
    });
  });

  describe("delete", () => {
    it("removes the note and its links and prunes orphaned people/topics", async () => {
      const service = new NoteService(db, () => createdAt);
      const note = await service.create("ask @B about #release");

      await service.delete(note.id);

      expect(await db.note.count()).toBe(0);
      expect(await db.notePerson.count()).toBe(0);
      expect(await db.noteTopic.count()).toBe(0);
      expect(await db.person.count()).toBe(0);
      expect(await db.topic.count()).toBe(0);
    });

    it("keeps people/topics still linked from another note", async () => {
      const service = new NoteService(db, () => createdAt);
      const note = await service.create("ask @B about #release");
      await service.create("@B again #release");

      await service.delete(note.id);

      expect(await db.person.count()).toBe(1);
      expect(await db.topic.count()).toBe(1);
      expect(await db.notePerson.count()).toBe(1);
      expect(await db.noteTopic.count()).toBe(1);
    });
  });

  describe("list", () => {
    it("returns open and completed notes newest first", async () => {
      const clock = clockAt(createdAt);
      const service = new NoteService(db, clock.now);
      const older = await service.create("older @B");
      clock.set(new Date(2026, 11, 16, 11, 0));
      const newer = await service.create("newer #release");
      await service.setCompleted(older.id, true);

      const notes = await service.list();

      expect(notes.map((n) => n.id)).toEqual([newer.id, older.id]);
      expect(notes[1].completedAt).not.toBeNull();
      expect(notes[1].people).toEqual([{ id: older.people[0].id, name: "B", source: "rule" }]);
      expect(notes[0].topics).toEqual([
        { id: newer.topics[0].id, name: "release", source: "rule" },
      ]);
    });

    it("breaks createdAt ties by id, descending", async () => {
      const service = new NoteService(db, () => createdAt);
      const a = await service.create("first");
      const b = await service.create("second");

      const ids = (await service.list()).map((n) => n.id);

      expect(ids).toEqual([a.id, b.id].sort().reverse());
    });
  });
});
