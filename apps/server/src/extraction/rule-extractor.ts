import * as chrono from "chrono-node";
import { offsetMinutesAt, zonedWallTimeToInstant } from "./time-zone";

export interface RuleExtraction {
  dueDate: Date | null;
  dueDateHasTime: boolean;
  people: string[];
  topics: string[];
}

// The lookbehind keeps emails (`bob@example.com`) and `C#` / `issue#42` from matching.
const MARKER_PATTERN = /(?<=^|[\s(["'])([@#])([\p{L}\p{N}_][\p{L}\p{M}\p{N}_\-./]*)/gu;
const TRAILING_PUNCTUATION = /[.\-/]+$/u;

export function normalizeMarkerKey(name: string): string {
  return name.normalize("NFC").toLowerCase();
}

export interface ExtractionReference {
  instant: Date;
  timeZone: string;
}

function resolveDueDate(start: chrono.ParsedComponents, timeZone: string): Date {
  const day = { year: start.get("year")!, month: start.get("month")!, day: start.get("day")! };
  if (!start.isCertain("hour")) {
    // Noon keeps the calendar day stable for viewers in nearby timezones.
    return zonedWallTimeToInstant({ ...day, hour: 12, minute: 0, second: 0 }, timeZone);
  }
  // Set when the text names a zone ("15:00 UTC") or is a duration ("in 2 hours"):
  // chrono's instant is already exact.
  if (start.isCertain("timezoneOffset")) return start.date();
  return zonedWallTimeToInstant(
    { ...day, hour: start.get("hour")!, minute: start.get("minute")!, second: start.get("second")! },
    timeZone,
  );
}

export function extractRules(text: string, reference: ExtractionReference): RuleExtraction {
  const people: string[] = [];
  const topics: string[] = [];
  const seenPeople = new Set<string>();
  const seenTopics = new Set<string>();

  // Markers are blanked with same-length whitespace (not removed) so `@may` / `#friday`
  // can't become dates and surrounding words aren't joined into a new date phrase.
  const textForDates = text.replace(MARKER_PATTERN, (match, sigil: string, token: string) => {
    const name = token.replace(TRAILING_PUNCTUATION, "");
    const [names, seen] = sigil === "@" ? [people, seenPeople] : [topics, seenTopics];
    const key = normalizeMarkerKey(name);
    if (!seen.has(key)) {
      seen.add(key);
      names.push(name);
    }
    return " ".repeat(sigil.length + name.length) + match.slice(sigil.length + name.length);
  });

  // Only the first date phrase is used: one due date per note.
  const first = chrono.parse(
    textForDates,
    { instant: reference.instant, timezone: offsetMinutesAt(reference.instant, reference.timeZone) },
    { forwardDate: true },
  )[0];
  const dueDateHasTime = first ? first.start.isCertain("hour") : false;

  return {
    dueDate: first ? resolveDueDate(first.start, reference.timeZone) : null,
    dueDateHasTime,
    people,
    topics,
  };
}
