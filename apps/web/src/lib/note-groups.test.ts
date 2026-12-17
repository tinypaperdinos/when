import { describe, expect, it } from "vitest";
import { groupNotes, NOTE_GROUPS, OLDER_AFTER_DAYS, type GroupableNote, type NoteGroupKey } from "./note-groups";

// Wednesday 2026-12-16 10:00 local.
const NOW = new Date(2026, 11, 16, 10, 0);

interface TestNote extends GroupableNote {
  id: string;
}

function note(id: string, fields: Partial<GroupableNote> = {}): TestNote {
  return {
    id,
    dueDate: null,
    dueDateHasTime: false,
    completedAt: null,
    updatedAt: NOW,
    ...fields,
  };
}

function timed(id: string, dueDate: Date): TestNote {
  return note(id, { dueDate, dueDateHasTime: true });
}

function dateOnly(id: string, year: number, month: number, day: number): TestNote {
  return note(id, { dueDate: new Date(year, month, day, 12), dueDateHasTime: false });
}

function groupOf(subject: TestNote, now: Date = NOW): NoteGroupKey {
  const groups = groupNotes([subject], now);
  const keys = (Object.keys(groups) as NoteGroupKey[]).filter((key) =>
    groups[key].includes(subject),
  );
  expect(keys).toHaveLength(1);
  return keys[0];
}

function ids(notes: TestNote[]): string[] {
  return notes.map((n) => n.id);
}

describe("groupNotes", () => {
  describe("midnight boundaries (G1)", () => {
    it("puts a timed note due at today 23:59:59.999 in today", () => {
      expect(groupOf(timed("a", new Date(2026, 11, 16, 23, 59, 59, 999)))).toBe("today");
    });

    it("puts a timed note due at tomorrow 00:00 in thisWeek", () => {
      expect(groupOf(timed("a", new Date(2026, 11, 17, 0, 0)))).toBe("thisWeek");
    });

    it("does not treat the next day's 00:00 as today when now is 23:59:59.999", () => {
      const lateNow = new Date(2026, 11, 16, 23, 59, 59, 999);
      expect(groupOf(timed("a", new Date(2026, 11, 17, 0, 0)), lateNow)).toBe("thisWeek");
    });

    it("puts a timed note due yesterday 23:59 in overdue", () => {
      expect(groupOf(timed("a", new Date(2026, 11, 15, 23, 59)))).toBe("overdue");
    });
  });

  describe("timed notes due today (G2)", () => {
    it("is overdue once its time has passed", () => {
      expect(groupOf(timed("a", new Date(2026, 11, 16, 9, 59)))).toBe("overdue");
    });

    it("is today when due exactly now", () => {
      expect(groupOf(timed("a", new Date(2026, 11, 16, 10, 0)))).toBe("today");
    });

    it("is today when due later today", () => {
      expect(groupOf(timed("a", new Date(2026, 11, 16, 10, 1)))).toBe("today");
    });
  });

  describe("date-only notes (G3)", () => {
    it("stays in today all afternoon even though it is stored at local noon", () => {
      const afternoon = new Date(2026, 11, 16, 15, 0);
      expect(groupOf(dateOnly("a", 2026, 11, 16), afternoon)).toBe("today");
    });

    it("is overdue when due yesterday", () => {
      expect(groupOf(dateOnly("a", 2026, 11, 15))).toBe("overdue");
    });

    it("is thisWeek when due tomorrow", () => {
      expect(groupOf(dateOnly("a", 2026, 11, 17))).toBe("thisWeek");
    });
  });

  describe("end of week (G4)", () => {
    it("puts Sunday 23:59:59.999 in thisWeek when now is Wednesday", () => {
      expect(groupOf(timed("a", new Date(2026, 11, 20, 23, 59, 59, 999)))).toBe("thisWeek");
    });

    it("puts Monday 00:00 in later when now is Wednesday", () => {
      expect(groupOf(timed("a", new Date(2026, 11, 21, 0, 0)))).toBe("later");
    });

    it("puts the next Monday in later when now is Sunday", () => {
      const sunday = new Date(2026, 11, 20, 10, 0);
      expect(groupOf(dateOnly("a", 2026, 11, 21), sunday)).toBe("later");
    });

    it("puts the same week's Sunday in thisWeek when now is Monday", () => {
      const monday = new Date(2026, 11, 14, 10, 0);
      expect(groupOf(dateOnly("a", 2026, 11, 20), monday)).toBe("thisWeek");
    });
  });

  describe("Older cut-off (G5)", () => {
    const exactlyCutoff = new Date(NOW.getTime() - OLDER_AFTER_DAYS * 24 * 60 * 60 * 1000);

    it("keeps an undated note updated exactly 14 days ago in undated", () => {
      expect(groupOf(note("a", { updatedAt: exactlyCutoff }))).toBe("undated");
    });

    it("moves an undated note updated 14 days and 1 ms ago to older", () => {
      const pastCutoff = new Date(exactlyCutoff.getTime() - 1);
      expect(groupOf(note("a", { updatedAt: pastCutoff }))).toBe("older");
    });

    it("does not move an old dated note to older", () => {
      const longAgo = new Date(2026, 0, 1);
      expect(groupOf(note("a", { ...dateOnly("a", 2026, 11, 18), updatedAt: longAgo }))).toBe(
        "thisWeek",
      );
    });
  });

  describe("done wins (G6)", () => {
    const completedAt = new Date(2026, 11, 16, 9, 0);

    it.each([
      ["overdue", { dueDate: new Date(2026, 11, 1, 12), dueDateHasTime: false }],
      ["dated later", { dueDate: new Date(2027, 0, 20, 12), dueDateHasTime: false }],
      ["undated", {}],
      ["old and undated", { updatedAt: new Date(2026, 0, 1) }],
    ])("puts a completed %s note in done", (_label, fields) => {
      expect(groupOf(note("a", { ...fields, completedAt }))).toBe("done");
    });
  });

  describe("ordering (G7)", () => {
    it("sorts dated groups by due date ascending and keeps input order for ties", () => {
      const groups = groupNotes(
        [
          dateOnly("fri", 2026, 11, 18),
          dateOnly("thu-1", 2026, 11, 17),
          dateOnly("thu-2", 2026, 11, 17),
          timed("thu-early", new Date(2026, 11, 17, 8, 0)),
        ],
        NOW,
      );

      expect(ids(groups.thisWeek)).toEqual(["thu-early", "thu-1", "thu-2", "fri"]);
    });

    it("sorts overdue, today and later by due date ascending", () => {
      const groups = groupNotes(
        [
          dateOnly("overdue-late", 2026, 11, 15),
          dateOnly("overdue-early", 2026, 11, 10),
          timed("today-late", new Date(2026, 11, 16, 18, 0)),
          timed("today-early", new Date(2026, 11, 16, 11, 0)),
          dateOnly("later-late", 2027, 1, 1),
          dateOnly("later-early", 2027, 0, 5),
        ],
        NOW,
      );

      expect(ids(groups.overdue)).toEqual(["overdue-early", "overdue-late"]);
      expect(ids(groups.today)).toEqual(["today-early", "today-late"]);
      expect(ids(groups.later)).toEqual(["later-early", "later-late"]);
    });

    it("keeps input order for undated and older", () => {
      const old = new Date(2026, 0, 1);
      const recentOld = new Date(2026, 5, 1);
      const groups = groupNotes(
        [
          note("undated-1", { updatedAt: new Date(2026, 11, 10) }),
          note("older-1", { updatedAt: old }),
          note("undated-2", { updatedAt: new Date(2026, 11, 15) }),
          note("older-2", { updatedAt: recentOld }),
        ],
        NOW,
      );

      expect(ids(groups.undated)).toEqual(["undated-1", "undated-2"]);
      expect(ids(groups.older)).toEqual(["older-1", "older-2"]);
    });

    it("sorts done by completedAt descending", () => {
      const groups = groupNotes(
        [
          note("first", { completedAt: new Date(2026, 11, 14) }),
          note("last", { completedAt: new Date(2026, 11, 16) }),
          note("middle", { completedAt: new Date(2026, 11, 15) }),
        ],
        NOW,
      );

      expect(ids(groups.done)).toEqual(["last", "middle", "first"]);
    });
  });

  it("returns every key with an empty array for empty input (G8)", () => {
    expect(groupNotes([], NOW)).toEqual({
      overdue: [],
      today: [],
      thisWeek: [],
      later: [],
      undated: [],
      older: [],
      done: [],
    });
  });

  it("accepts ISO wire strings for every date field", () => {
    const wire = note("a", {
      dueDate: new Date(2026, 11, 17, 12).toISOString(),
      updatedAt: new Date(2026, 0, 1).toISOString(),
    });
    const done = note("b", {
      completedAt: new Date(2026, 11, 15).toISOString(),
      updatedAt: new Date(2026, 0, 1).toISOString(),
    });
    const old = note("c", { updatedAt: new Date(2026, 0, 1).toISOString() });

    const groups = groupNotes([wire, done, old], NOW);

    expect(ids(groups.thisWeek)).toEqual(["a"]);
    expect(ids(groups.done)).toEqual(["b"]);
    expect(ids(groups.older)).toEqual(["c"]);
  });

  it("lists every group key once, in display order", () => {
    expect(NOTE_GROUPS.map((group) => group.key)).toEqual([
      "overdue",
      "today",
      "thisWeek",
      "later",
      "undated",
      "older",
      "done",
    ]);
  });
});
