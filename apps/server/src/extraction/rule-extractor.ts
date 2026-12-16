import * as chrono from "chrono-node";

export interface RuleExtraction {
  dueDate: Date | null;
  dueDateHasTime: boolean;
  people: string[];
  topics: string[];
}

// The lookbehind keeps emails (`bob@example.com`) and `C#` / `issue#42` from matching.
const MARKER_PATTERN = /(?<=^|[\s(["'])([@#])([\p{L}\p{N}_][\p{L}\p{N}_\-./]*)/gu;
const TRAILING_PUNCTUATION = /[.\-/]+$/u;

export function normalizeMarkerKey(name: string): string {
  return name.normalize("NFC").toLowerCase();
}

export function extractRules(text: string, referenceDate: Date): RuleExtraction {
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
  const first = chrono.parse(textForDates, referenceDate, { forwardDate: true })[0];

  return {
    dueDate: first ? first.start.date() : null,
    dueDateHasTime: first ? first.start.isCertain("hour") : false,
    people,
    topics,
  };
}
