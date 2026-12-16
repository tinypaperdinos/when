import { describe, expect, it } from "vitest";
import { formatNoteDueDate } from "./note-due-date-format";

describe("formatNoteDueDate", () => {
  it("formats a date-only due date without a time", () => {
    expect(formatNoteDueDate(new Date(2026, 11, 18, 12), false, "en-US")).toBe("Fri, Dec 18");
  });

  it("adds the time for a timed due date", () => {
    expect(formatNoteDueDate(new Date(2026, 11, 18, 14, 0), true, "en-US")).toBe(
      "Fri, Dec 18, 14:00",
    );
  });

  it("accepts an ISO wire string", () => {
    const wire = new Date(2026, 11, 18, 9, 5).toISOString();
    expect(formatNoteDueDate(wire, true, "en-US")).toBe("Fri, Dec 18, 09:05");
  });
});
