import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  offsetMinutesAt,
  resolveTimeZone,
  serverTimeZone,
  zonedWallTimeToInstant,
} from "./time-zone";

const previousTZ = process.env.TZ;

function pinServerZone(timeZone: string) {
  beforeAll(() => {
    process.env.TZ = timeZone;
  });
  afterAll(() => {
    if (previousTZ === undefined) delete process.env.TZ;
    else process.env.TZ = previousTZ;
  });
}

function wall(year: number, month: number, day: number, hour: number, minute = 0) {
  return { year, month, day, hour, minute, second: 0 };
}

describe("resolveTimeZone", () => {
  pinServerZone("Asia/Tokyo");

  it("runs with the server zone pinned (fails rather than skipping if TZ is ignored)", () => {
    expect(serverTimeZone()).toBe("Asia/Tokyo");
  });

  it.each([undefined, ""])("falls back to the server zone for %j", (requested) => {
    expect(resolveTimeZone(requested)).toBe("Asia/Tokyo");
  });

  it.each(["Not/A_Zone", "Etc/Unknown"])("falls back to the server zone for %j", (requested) => {
    expect(resolveTimeZone(requested)).toBe("Asia/Tokyo");
  });

  it.each(["Europe/Berlin", "America/New_York", "UTC", "+01:00"])(
    "returns the valid zone %j as is",
    (requested) => {
      expect(resolveTimeZone(requested)).toBe(requested);
    },
  );
});

describe("offsetMinutesAt", () => {
  it.each([
    ["Europe/Berlin", "2026-12-17T00:00:00Z", 60],
    ["America/New_York", "2026-12-17T00:00:00Z", -300],
    ["Asia/Kolkata", "2026-12-17T00:00:00Z", 330],
    ["Asia/Kathmandu", "2026-12-17T00:00:00Z", 345],
    ["America/St_Johns", "2026-12-17T00:00:00Z", -210],
    ["UTC", "2026-12-17T00:00:00Z", 0],
    // Berlin springs forward at 2027-03-28T01:00Z and falls back at 2027-10-31T01:00Z.
    ["Europe/Berlin", "2027-03-28T00:59:59Z", 60],
    ["Europe/Berlin", "2027-03-28T01:00:00Z", 120],
    ["Europe/Berlin", "2027-10-31T00:59:59Z", 120],
    ["Europe/Berlin", "2027-10-31T01:00:00Z", 60],
  ])("is %s at %s: %i minutes", (timeZone, iso, expected) => {
    expect(offsetMinutesAt(new Date(iso), timeZone)).toBe(expected);
  });

  it("ignores milliseconds", () => {
    expect(offsetMinutesAt(new Date("2026-12-17T00:00:00.999Z"), "Europe/Berlin")).toBe(60);
  });

  it("reads local midnight as hour 0", () => {
    expect(offsetMinutesAt(new Date("2026-12-16T23:00:00Z"), "Europe/Berlin")).toBe(60);
  });

  it("reads hour 24 from older ICU versions as midnight", () => {
    const parts: Intl.DateTimeFormatPart[] = [
      { type: "year", value: "2026" },
      { type: "month", value: "12" },
      { type: "day", value: "17" },
      { type: "hour", value: "24" },
      { type: "minute", value: "00" },
      { type: "second", value: "00" },
    ];
    const formatToParts = vi
      .spyOn(Intl.DateTimeFormat.prototype, "formatToParts")
      .mockReturnValue(parts);

    try {
      expect(offsetMinutesAt(new Date("2026-12-16T23:00:00Z"), "Europe/Berlin")).toBe(60);
    } finally {
      formatToParts.mockRestore();
    }
  });
});

describe("zonedWallTimeToInstant", () => {
  it.each([
    ["Europe/Berlin", wall(2026, 12, 17, 15), "2026-12-17T14:00:00.000Z"],
    ["America/New_York", wall(2026, 12, 16, 12), "2026-12-16T17:00:00.000Z"],
    ["Asia/Kathmandu", wall(2026, 12, 17, 12), "2026-12-17T06:15:00.000Z"],
    ["UTC", wall(2026, 12, 17, 0, 30), "2026-12-17T00:30:00.000Z"],
  ])("converts a plain %s wall time", (timeZone, wallTime, expected) => {
    expect(zonedWallTimeToInstant(wallTime, timeZone).toISOString()).toBe(expected);
  });

  it.each([
    ["Europe/Berlin", wall(2027, 3, 28, 2, 30), "2027-03-28T01:30:00.000Z"],
    ["America/New_York", wall(2026, 3, 8, 2, 30), "2026-03-08T07:30:00.000Z"],
  ])("moves a %s time inside the spring-forward gap forward by the gap", (timeZone, wallTime, expected) => {
    expect(zonedWallTimeToInstant(wallTime, timeZone).toISOString()).toBe(expected);
  });

  it.each([
    ["Europe/Berlin", wall(2027, 10, 31, 2, 30), "2027-10-31T00:30:00.000Z"],
    ["America/New_York", wall(2026, 11, 1, 1, 30), "2026-11-01T05:30:00.000Z"],
  ])("takes the earlier occurrence of an ambiguous %s fall-back time", (timeZone, wallTime, expected) => {
    expect(zonedWallTimeToInstant(wallTime, timeZone).toISOString()).toBe(expected);
  });

  it("round-trips through offsetMinutesAt", () => {
    const instant = zonedWallTimeToInstant(wall(2027, 7, 1, 9, 45), "Europe/Berlin");

    expect(instant.toISOString()).toBe("2027-07-01T07:45:00.000Z");
    expect(offsetMinutesAt(instant, "Europe/Berlin")).toBe(120);
  });

  describe.each([
    { timeZone: "Europe/Berlin", decemberOffset: -60 },
    { timeZone: "America/New_York", decemberOffset: 300 },
    { timeZone: "Asia/Kathmandu", decemberOffset: -345 },
  ])(
    "matches JS Date local times under TZ=$timeZone",
    ({ timeZone, decemberOffset }) => {
      pinServerZone(timeZone);

      it("runs with the zone pinned (fails rather than skipping if TZ is ignored)", () => {
        expect(new Date(Date.UTC(2026, 11, 17)).getTimezoneOffset()).toBe(decemberOffset);
      });

      it.each([
        wall(2026, 12, 17, 12),
        wall(2027, 3, 28, 2, 30),
        wall(2026, 3, 8, 2, 30),
        wall(2027, 10, 31, 2, 30),
        wall(2026, 11, 1, 1, 30),
      ])("for %o", (wallTime) => {
        const { year, month, day, hour, minute } = wallTime;
        expect(zonedWallTimeToInstant(wallTime, timeZone)).toEqual(
          new Date(year, month - 1, day, hour, minute),
        );
      });
    },
  );
});
