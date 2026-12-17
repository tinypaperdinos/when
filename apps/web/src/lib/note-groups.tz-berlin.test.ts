import { afterAll, describe, expect, it } from "vitest";
import { groupNotes, type GroupableNote, type NoteGroupKey } from "./note-groups";

// Must run before any Date is created in this file.
const previousTZ = process.env.TZ;
process.env.TZ = "Europe/Berlin";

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

// The server's due dates for a note captured at Thu 17 Dec 00:27 in Berlin, while a
// UTC server is still on Wed 16 Dec.
describe("groupNotes for date-only notes captured in Berlin just after midnight", () => {
  it("runs under Europe/Berlin (fails rather than skipping if TZ is ignored)", () => {
    expect(new Date(2026, 11, 17, 12).getTimezoneOffset()).toBe(-60);
  });

  const now = new Date(2026, 11, 17, 0, 27);

  it("puts 'today' (noon Berlin) in today", () => {
    expect(groupOfDateOnly("2026-12-17T11:00:00.000Z", now)).toBe("today");
  });

  it("puts 'tomorrow' (Fri, noon Berlin) in thisWeek", () => {
    expect(groupOfDateOnly("2026-12-18T11:00:00.000Z", now)).toBe("thisWeek");
  });

  it("puts the old server-zone value for 'today' (noon UTC on the 16th) in overdue", () => {
    expect(groupOfDateOnly("2026-12-16T12:00:00.000Z", now)).toBe("overdue");
  });
});
