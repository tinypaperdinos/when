import { afterAll, describe, expect, it } from "vitest";
import { groupNotes, type GroupableNote, type NoteGroupKey } from "./note-groups";

// Must run before any Date is created in this file.
const previousTZ = process.env.TZ;
process.env.TZ = "America/New_York";

afterAll(() => {
  if (previousTZ === undefined) delete process.env.TZ;
  else process.env.TZ = previousTZ;
});

function groupOfDateOnly(dueDate: string, now: Date): NoteGroupKey {
  const subject: GroupableNote = {
    dueDate,
    dueDateHasTime: false,
    completedAt: null,
    updatedAt: now,
  };
  const groups = groupNotes([subject], now);
  return (Object.keys(groups) as NoteGroupKey[]).find((key) => groups[key].includes(subject))!;
}

// The server's due dates for a note captured at Wed 16 Dec 22:30 in New York, while a
// UTC server is already on Thu 17 Dec.
describe("groupNotes for date-only notes captured in New York late in the evening", () => {
  it("runs under America/New_York (fails rather than skipping if TZ is ignored)", () => {
    expect(new Date(2026, 11, 17, 12).getTimezoneOffset()).toBe(300);
  });

  const now = new Date(2026, 11, 16, 22, 30);

  it("puts 'today' (noon New York) in today", () => {
    expect(groupOfDateOnly("2026-12-16T17:00:00.000Z", now)).toBe("today");
  });

  it("puts 'tomorrow' (Thu, noon New York) in thisWeek", () => {
    expect(groupOfDateOnly("2026-12-17T17:00:00.000Z", now)).toBe("thisWeek");
  });

  it("puts the old server-zone value for 'today' (noon UTC on the 17th) in thisWeek", () => {
    expect(groupOfDateOnly("2026-12-17T12:00:00.000Z", now)).toBe("thisWeek");
  });
});
