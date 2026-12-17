import { describe, expect, it } from "vitest";
import { extractRules, normalizeMarkerKey } from "./rule-extractor";
import { serverTimeZone } from "./time-zone";

function inServerZone(instant: Date) {
  return { instant, timeZone: serverTimeZone() };
}

// Wednesday, 16 December 2026, 10:00 local time.
const reference = inServerZone(new Date(2026, 11, 16, 10, 0));

const empty = { dueDate: null, dueDateHasTime: false, people: [], topics: [] };

function calendarDay(date: Date | null) {
  return date && [date.getFullYear(), date.getMonth(), date.getDate()];
}

describe("extractRules", () => {
  it("extracts nothing from text without markers or dates", () => {
    expect(extractRules("Buy milk", reference)).toEqual(empty);
  });

  it.each(["", "   ", "\n\t"])("returns the empty result for blank text %j", (text) => {
    expect(extractRules(text, reference)).toEqual(empty);
  });

  it("extracts the issue's example: person, topic, and dated time", () => {
    expect(
      extractRules("Discuss topic A with @B tomorrow 14:00 #release", reference),
    ).toEqual({
      dueDate: new Date(2026, 11, 17, 14, 0),
      dueDateHasTime: true,
      people: ["B"],
      topics: ["release"],
    });
  });

  it("resolves a weekday with a time", () => {
    const result = extractRules("sync fri 14:00", reference);

    expect(result.dueDate).toEqual(new Date(2026, 11, 18, 14, 0));
    expect(result.dueDateHasTime).toBe(true);
  });

  it("resolves 'tomorrow at 5pm' with the time marked certain", () => {
    const result = extractRules("Call mom tomorrow at 5pm", reference);

    expect(result.dueDate).toEqual(new Date(2026, 11, 17, 17, 0));
    expect(result.dueDateHasTime).toBe(true);
  });

  it("resolves a date-only phrase to the right calendar day without a time", () => {
    const result = extractRules("renew passport tomorrow", reference);

    expect(calendarDay(result.dueDate)).toEqual([2026, 11, 17]);
    expect(result.dueDateHasTime).toBe(false);
  });

  it.each([
    { text: "call @B tomorrow", at: "09:00", expected: new Date(2026, 11, 17, 12, 0) },
    { text: "call @B tomorrow", at: "23:30", expected: new Date(2026, 11, 17, 12, 0) },
    { text: "today", at: "00:15", expected: new Date(2026, 11, 16, 12, 0) },
    { text: "in 3 days", at: "09:00", expected: new Date(2026, 11, 19, 12, 0) },
    { text: "tonight", at: "09:00", expected: new Date(2026, 11, 16, 12, 0) },
  ])("pins date-only $text captured at $at to local noon", ({ text, at, expected }) => {
    const [hours, minutes] = at.split(":").map(Number);
    const result = extractRules(text, inServerZone(new Date(2026, 11, 16, hours, minutes)));

    expect(result.dueDate).toEqual(expected);
    expect(result.dueDateHasTime).toBe(false);
  });

  it("resolves 'by Dec 20th' to that day without a time, at chrono's implied local noon", () => {
    const result = extractRules("report by Dec 20th", reference);

    expect(result.dueDate).toEqual(new Date(2026, 11, 20, 12, 0));
    expect(result.dueDateHasTime).toBe(false);
  });

  it("resolves 'in 3 days' to the correct day offset", () => {
    expect(calendarDay(extractRules("in 3 days", reference).dueDate)).toEqual([
      2026, 11, 19,
    ]);
  });

  it("resolves 'next monday' relative to the reference date", () => {
    expect(calendarDay(extractRules("next monday", reference).dueDate)).toEqual([
      2026, 11, 21,
    ]);
  });

  it("resolves a bare date that already passed this year into the next year", () => {
    expect(calendarDay(extractRules("dentist Jan 3", reference).dueDate)).toEqual([
      2027, 0, 3,
    ]);
  });

  it("uses only the first date phrase", () => {
    const result = extractRules("tomorrow 9:00 or fri 16:00", reference);

    expect(result.dueDate).toEqual(new Date(2026, 11, 17, 9, 0));
  });

  it("resolves relative phrases against the given reference date", () => {
    const later = inServerZone(new Date(2027, 2, 1, 10, 0));

    expect(calendarDay(extractRules("tomorrow", later).dueDate)).toEqual([2027, 2, 2]);
  });

  it.each([
    ["@may", { people: ["may"], topics: [] }],
    ["@Monday", { people: ["Monday"], topics: [] }],
    ["#friday", { people: [], topics: ["friday"] }],
    ["ask @tomorrow about #today", { people: ["tomorrow"], topics: ["today"] }],
  ])("does not read the date-like marker %j as a date", (text, markers) => {
    expect(extractRules(text, reference)).toEqual({ ...empty, ...markers });
  });

  it("extracts both a marker and an adjacent date phrase", () => {
    const result = extractRules("@B tomorrow", reference);

    expect(result.people).toEqual(["B"]);
    expect(calendarDay(result.dueDate)).toEqual([2026, 11, 17]);
  });

  it("does not treat an email address as a person", () => {
    expect(extractRules("mail bob@example.com", reference).people).toEqual([]);
  });

  it.each(["Learn C#", "see issue#42"])("does not treat %j as a topic", (text) => {
    expect(extractRules(text, reference).topics).toEqual([]);
  });

  it.each(["Section #", "Section # tag", "at @", "ask @ B"])(
    "ignores a sigil not followed by a name in %j",
    (text) => {
      expect(extractRules(text, reference)).toEqual(empty);
    },
  );

  it.each([
    ["with @B, tomorrow", ["B"]],
    ["ask @B.", ["B"]],
    ["ask @B- later", ["B"]],
    ["ask @B/", ["B"]],
    ["ask @anna.k today", ["anna.k"]],
    ["(@B)", ["B"]],
    ['"@B"', ["B"]],
    ["'@B'", ["B"]],
    ["[@B]", ["B"]],
    ["@B", ["B"]],
  ])("extracts the person from %j", (text, people) => {
    expect(extractRules(text, reference).people).toEqual(people);
  });

  it.each([
    ["(#release)", ["release"]],
    ["ship #release-2.1", ["release-2.1"]],
    ["ship #release-2.1.", ["release-2.1"]],
    ["#v2_final", ["v2_final"]],
  ])("extracts the topic from %j", (text, topics) => {
    expect(extractRules(text, reference).topics).toEqual(topics);
  });

  it("extracts Unicode names", () => {
    const result = extractRules("ask @Jürgen about #Übergabe", reference);

    expect(result.people).toEqual(["Jürgen"]);
    expect(result.topics).toEqual(["Übergabe"]);
  });

  it.each([
    ["@Ju\u0308rgen", ["Ju\u0308rgen"], []],
    ["@अनिल today", ["अनिल"], []],
    ["#U\u0308bergabe", [], ["U\u0308bergabe"]],
  ])("keeps combining marks inside the name in %j", (text, people, topics) => {
    const result = extractRules(text, reference);

    expect(result.people).toEqual(people);
    expect(result.topics).toEqual(topics);
  });

  it("dedupes case-insensitively, keeping the first-seen casing", () => {
    const result = extractRules("@b and @B on #Release #release", reference);

    expect(result.people).toEqual(["b"]);
    expect(result.topics).toEqual(["Release"]);
  });

  it("keeps multiple people and topics in order of appearance", () => {
    const result = extractRules("#ops @Carol then @alice #infra and @Bob", reference);

    expect(result.people).toEqual(["Carol", "alice", "Bob"]);
    expect(result.topics).toEqual(["ops", "infra"]);
  });

  it("does not modify the input text", () => {
    const text = "  Discuss with @B tomorrow #release  ";
    const result = extractRules(text, reference);

    expect(text).toBe("  Discuss with @B tomorrow #release  ");
    expect(Object.keys(result).sort()).toEqual([
      "dueDate",
      "dueDateHasTime",
      "people",
      "topics",
    ]);
  });
});

describe("normalizeMarkerKey", () => {
  it("lowercases", () => {
    expect(normalizeMarkerKey("ReLease")).toBe("release");
  });

  it("treats composed and decomposed Unicode forms as the same key", () => {
    expect(normalizeMarkerKey("Ju\u0308rgen")).toBe(normalizeMarkerKey("J\u00fcrgen"));
  });
});
