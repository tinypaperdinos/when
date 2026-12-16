import { afterAll, describe, expect, it } from "vitest";
import { groupNotes, type GroupableNote, type NoteGroupKey } from "./note-groups";

// Must run before any Date is created in this file. Europe/Berlin springs forward on
// Sunday 2027-03-28 and falls back on Sunday 2027-10-31.
const previousTZ = process.env.TZ;
process.env.TZ = "Europe/Berlin";

afterAll(() => {
  if (previousTZ === undefined) delete process.env.TZ;
  else process.env.TZ = previousTZ;
});

function groupOfTimed(dueDate: Date, now: Date): NoteGroupKey {
  const subject: GroupableNote = {
    dueDate,
    dueDateHasTime: true,
    completedAt: null,
    updatedAt: now,
  };
  const groups = groupNotes([subject], now);
  return (Object.keys(groups) as NoteGroupKey[]).find((key) => groups[key].includes(subject))!;
}

describe("groupNotes across DST changes (G9)", () => {
  it("runs under Europe/Berlin (fails rather than skipping if TZ is ignored)", () => {
    expect(new Date(2027, 2, 29, 12).getTimezoneOffset()).toBe(-120);
    expect(new Date(2027, 2, 27, 12).getTimezoneOffset()).toBe(-60);
  });

  describe("spring-forward week", () => {
    const wednesday = new Date(2027, 2, 24, 10, 0);

    it("puts Sunday 23:30 in thisWeek", () => {
      expect(groupOfTimed(new Date(2027, 2, 28, 23, 30), wednesday)).toBe("thisWeek");
    });

    it("puts Monday 00:30 in later", () => {
      expect(groupOfTimed(new Date(2027, 2, 29, 0, 30), wednesday)).toBe("later");
    });
  });

  describe("fall-back week", () => {
    const wednesday = new Date(2027, 9, 27, 10, 0);

    it("puts Sunday 23:30 in thisWeek", () => {
      expect(groupOfTimed(new Date(2027, 9, 31, 23, 30), wednesday)).toBe("thisWeek");
    });

    it("puts Monday 00:00 in later", () => {
      expect(groupOfTimed(new Date(2027, 10, 1, 0, 0), wednesday)).toBe("later");
    });
  });

  describe("on the spring-forward day itself", () => {
    const sunday = new Date(2027, 2, 28, 10, 0);

    it("puts 23:30 the same day in today", () => {
      expect(groupOfTimed(new Date(2027, 2, 28, 23, 30), sunday)).toBe("today");
    });

    it("puts Monday 00:30 in later, not today", () => {
      expect(groupOfTimed(new Date(2027, 2, 29, 0, 30), sunday)).toBe("later");
    });
  });
});
