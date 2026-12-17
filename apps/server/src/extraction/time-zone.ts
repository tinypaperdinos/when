const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

export interface WallTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

// Read on every call, not at module load, so a changed `process.env.TZ` takes effect.
export function serverTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function resolveTimeZone(requested: string | undefined): string {
  if (!requested) return serverTimeZone();
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: requested });
    return requested;
  } catch {
    return serverTimeZone();
  }
}

export function offsetMinutesAt(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)!.value);

  // Older ICU versions report midnight as hour 24 even with h23.
  const wallAsUtc = Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour") % 24,
    part("minute"),
    part("second"),
  );
  // Rounding absorbs the milliseconds formatToParts drops.
  return Math.round((wallAsUtc - instant.getTime()) / MINUTE_MS);
}

// Resolves DST edge cases like JS `Date` does for local times: a time inside a
// spring-forward gap moves forward by the gap, an ambiguous fall-back time takes the
// earlier occurrence. Assumes at most one transition within a day of the wall time.
export function zonedWallTimeToInstant(wall: WallTime, timeZone: string): Date {
  const wallAsUtc = Date.UTC(
    wall.year,
    wall.month - 1,
    wall.day,
    wall.hour,
    wall.minute,
    wall.second,
  );
  const before = offsetMinutesAt(new Date(wallAsUtc - DAY_MS), timeZone);
  const after = offsetMinutesAt(new Date(wallAsUtc + DAY_MS), timeZone);

  const valid = [...new Set([before, after])]
    .map((offset) => ({ offset, instant: wallAsUtc - offset * MINUTE_MS }))
    .filter(({ offset, instant }) => offsetMinutesAt(new Date(instant), timeZone) === offset)
    .map(({ instant }) => instant);

  if (valid.length === 0) return new Date(wallAsUtc - before * MINUTE_MS);
  return new Date(Math.min(...valid));
}
