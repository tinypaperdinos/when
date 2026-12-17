import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { extractRules } from "./rule-extractor";

function dueAt(text: string, instant: string, timeZone: string) {
  const { dueDate, dueDateHasTime } = extractRules(text, {
    instant: new Date(instant),
    timeZone,
  });
  return { dueDate: dueDate?.toISOString() ?? null, dueDateHasTime };
}

// Server zones that differ from every requested zone below, so a result that leaks the
// server's zone shows up as a wrong instant.
describe.each([
  { serverZone: "UTC", decemberOffset: 0 },
  { serverZone: "Asia/Tokyo", decemberOffset: -540 },
])("extractRules with the server in $serverZone", ({ serverZone, decemberOffset }) => {
  const previousTZ = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = serverZone;
  });
  afterAll(() => {
    if (previousTZ === undefined) delete process.env.TZ;
    else process.env.TZ = previousTZ;
  });

  it("runs with the server zone pinned (fails rather than skipping if TZ is ignored)", () => {
    expect(new Date(Date.UTC(2026, 11, 17)).getTimezoneOffset()).toBe(decemberOffset);
  });

  describe("Europe/Berlin, already on Thu 17 Dec 00:27 while UTC is on the 16th", () => {
    const instant = "2026-12-16T23:27:00Z";

    it.each([
      ["today", "2026-12-17T11:00:00.000Z", false],
      ["tomorrow", "2026-12-18T11:00:00.000Z", false],
      ["at 3pm", "2026-12-17T14:00:00.000Z", true],
      ["friday", "2026-12-18T11:00:00.000Z", false],
    ])("resolves %j to %s", (text, dueDate, dueDateHasTime) => {
      expect(dueAt(text, instant, "Europe/Berlin")).toEqual({ dueDate, dueDateHasTime });
    });
  });

  describe("America/New_York, still on Wed 16 Dec 22:30 while UTC is on the 17th", () => {
    const instant = "2026-12-17T03:30:00Z";

    it.each([
      ["today", "2026-12-16T17:00:00.000Z", false],
      ["tomorrow", "2026-12-17T17:00:00.000Z", false],
      ["at 11pm", "2026-12-17T04:00:00.000Z", true],
    ])("resolves %j to %s", (text, dueDate, dueDateHasTime) => {
      expect(dueAt(text, instant, "America/New_York")).toEqual({ dueDate, dueDateHasTime });
    });
  });

  describe("non-whole-hour offsets", () => {
    it.each([
      ["Asia/Kolkata", "today", "2026-12-17T06:30:00.000Z", false],
      ["Asia/Kolkata", "today at 3pm", "2026-12-17T09:30:00.000Z", true],
      ["Asia/Kathmandu", "tomorrow", "2026-12-18T06:15:00.000Z", false],
      ["Asia/Kathmandu", "tomorrow 9:00", "2026-12-18T03:15:00.000Z", true],
    ])("resolves %s %j to %s", (timeZone, text, dueDate, dueDateHasTime) => {
      expect(dueAt(text, "2026-12-16T23:27:00Z", timeZone)).toEqual({
        dueDate,
        dueDateHasTime,
      });
    });
  });

  describe("Europe/Berlin across DST changes, captured in December", () => {
    const instant = "2026-12-16T23:27:00Z";

    it("resolves a timed date past spring-forward with the summer offset", () => {
      expect(dueAt("april 2 at 3pm", instant, "Europe/Berlin")).toEqual({
        dueDate: "2027-04-02T13:00:00.000Z",
        dueDateHasTime: true,
      });
    });

    it("resolves a date-only date past spring-forward to noon CEST", () => {
      expect(dueAt("april 2", instant, "Europe/Berlin")).toEqual({
        dueDate: "2027-04-02T10:00:00.000Z",
        dueDateHasTime: false,
      });
    });

    it("moves a time inside the spring-forward gap forward by the gap", () => {
      expect(dueAt("march 28 2027 at 2:30", instant, "Europe/Berlin")).toEqual({
        dueDate: "2027-03-28T01:30:00.000Z",
        dueDateHasTime: true,
      });
    });

    it("takes the earlier occurrence of an ambiguous fall-back time", () => {
      expect(dueAt("october 31 2027 at 2:30", instant, "Europe/Berlin")).toEqual({
        dueDate: "2027-10-31T00:30:00.000Z",
        dueDateHasTime: true,
      });
    });
  });

  describe("a reference instant on a DST day", () => {
    it("keeps 'today' on the fall-back day when captured at 00:30 local", () => {
      // 2027-10-30T22:30Z is 00:30 CEST on Sun 31 Oct; with the winter offset it would
      // still be Saturday.
      expect(dueAt("today", "2027-10-30T22:30:00Z", "Europe/Berlin")).toEqual({
        dueDate: "2027-10-31T11:00:00.000Z",
        dueDateHasTime: false,
      });
    });

    it("keeps 'today' on the spring-forward day when captured at 00:30 local", () => {
      // 2027-03-27T23:30Z is 00:30 CET on Sun 28 Mar; noon that day is CEST.
      expect(dueAt("today", "2027-03-27T23:30:00Z", "Europe/Berlin")).toEqual({
        dueDate: "2027-03-28T10:00:00.000Z",
        dueDateHasTime: false,
      });
    });
  });

  describe("chrono's instant is kept when its offset is certain", () => {
    it.each([
      ["today 15:00 UTC", "2026-12-17T15:00:00.000Z"],
      ["today 3pm CET", "2026-12-17T14:00:00.000Z"],
    ])("an explicit zone in %j wins over the requested zone", (text, dueDate) => {
      expect(dueAt(text, "2026-12-16T23:27:00Z", "Europe/Berlin")).toEqual({
        dueDate,
        dueDateHasTime: true,
      });
    });

    it("keeps 'in 2 hours' an instant shift across the spring-forward gap", () => {
      // 01:30 CET, just before the gap; a wall-clock rebuild would give 03:30 CEST = 01:30Z.
      expect(dueAt("in 2 hours", "2027-03-28T00:30:00Z", "Europe/Berlin")).toEqual({
        dueDate: "2027-03-28T02:30:00.000Z",
        dueDateHasTime: true,
      });
    });
  });

  describe("date-only phrases with an implied hour", () => {
    it.each([
      ["tonight", "2026-12-17T11:00:00.000Z"],
      ["by Dec 20th", "2026-12-20T11:00:00.000Z"],
    ])("pins %j to noon in the requested zone", (text, dueDate) => {
      expect(dueAt(text, "2026-12-16T23:27:00Z", "Europe/Berlin")).toEqual({
        dueDate,
        dueDateHasTime: false,
      });
    });
  });
});
