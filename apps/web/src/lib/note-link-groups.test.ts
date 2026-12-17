import { describe, expect, it } from "vitest";
import {
  groupNotesByPerson,
  groupNotesByTopic,
  type LinkGroup,
  type LinkGroupableNote,
  type LinkedName,
} from "./note-link-groups";

interface TestNote extends LinkGroupableNote {
  id: string;
}

function note(id: string, fields: Partial<LinkGroupableNote> = {}): TestNote {
  return { id, completedAt: null, dueDate: null, people: [], topics: [], ...fields };
}

function person(id: string, name: string = id): LinkedName {
  return { id, name };
}

function summary(groups: LinkGroup<TestNote>[]) {
  return groups.map((group) => ({
    id: group.id,
    name: group.name,
    notes: group.notes.map((n) => n.id),
  }));
}

describe("groupNotesByPerson", () => {
  it("returns no groups for no notes", () => {
    expect(groupNotesByPerson([])).toEqual([]);
  });

  it("groups notes that share a person id", () => {
    const b = person("p-b", "B");
    const groups = groupNotesByPerson([note("n1", { people: [b] }), note("n2", { people: [b] })]);

    expect(summary(groups)).toEqual([{ id: "p-b", name: "B", notes: ["n1", "n2"] }]);
  });

  it("keeps different ids separate even when their names differ only in case", () => {
    const groups = groupNotesByPerson([
      note("n1", { people: [person("p1", "B")] }),
      note("n2", { people: [person("p2", "b")] }),
    ]);

    expect(groups.map((group) => group.id).sort()).toEqual(["p1", "p2"]);
  });

  it("labels a group with the first name seen for its id", () => {
    const groups = groupNotesByPerson([
      note("n1", { people: [person("p1", "Bea")] }),
      note("n2", { people: [person("p1", "bea")] }),
    ]);

    expect(groups.map((group) => group.name)).toEqual(["Bea"]);
  });

  it("excludes completed notes and drops a person whose notes are all completed", () => {
    const b = person("p-b", "B");
    const c = person("p-c", "C");
    const groups = groupNotesByPerson([
      note("open", { people: [b] }),
      note("done-b", { people: [b], completedAt: "2026-12-15T10:00:00.000Z" }),
      note("done-c", { people: [c], completedAt: new Date(2026, 11, 15) }),
    ]);

    expect(summary(groups)).toEqual([{ id: "p-b", name: "B", notes: ["open"] }]);
  });

  it("lists a note with several people under each, and a note with none nowhere", () => {
    const groups = groupNotesByPerson([
      note("both", { people: [person("a"), person("b")] }),
      note("none"),
    ]);

    expect(summary(groups)).toEqual([
      { id: "a", name: "a", notes: ["both"] },
      { id: "b", name: "b", notes: ["both"] },
    ]);
  });

  it("lists a note once even if its people repeat an id", () => {
    const groups = groupNotesByPerson([note("n1", { people: [person("a"), person("a")] })]);

    expect(summary(groups)).toEqual([{ id: "a", name: "a", notes: ["n1"] }]);
  });

  it("orders groups by open-note count, descending", () => {
    const groups = groupNotesByPerson([
      note("n1", { people: [person("p-al", "Al")] }),
      note("n2", { people: [person("p-zoe", "zoe")] }),
      note("n3", { people: [person("p-zoe", "zoe")] }),
    ]);

    expect(groups.map((group) => group.name)).toEqual(["zoe", "Al"]);
  });

  it("breaks count ties by case-insensitive name", () => {
    const groups = groupNotesByPerson([
      note("n1", { people: [person("p1", "carl")] }),
      note("n2", { people: [person("p2", "Bob")] }),
      note("n3", { people: [person("p3", "al")] }),
    ]);

    expect(groups.map((group) => group.name)).toEqual(["al", "Bob", "carl"]);
  });

  it("breaks name ties by id", () => {
    const groups = groupNotesByPerson([
      note("n1", { people: [person("p2", "Dee")] }),
      note("n2", { people: [person("p1", "dee")] }),
    ]);

    expect(groups.map((group) => group.id)).toEqual(["p1", "p2"]);
  });

  it("orders notes dated soonest first, then undated in input order", () => {
    const a = person("a");
    const groups = groupNotesByPerson([
      note("undated-1", { people: [a] }),
      note("dated-late", { people: [a], dueDate: "2026-12-20T12:00:00.000Z" }),
      note("undated-2", { people: [a] }),
      note("dated-soon", { people: [a], dueDate: new Date("2026-12-17T12:00:00.000Z") }),
    ]);

    expect(groups[0].notes.map((n) => n.id)).toEqual([
      "dated-soon",
      "dated-late",
      "undated-1",
      "undated-2",
    ]);
  });
});

describe("groupNotesByTopic", () => {
  it("groups by topics, not people", () => {
    const groups = groupNotesByTopic([
      note("n1", { people: [person("p-b", "B")], topics: [person("t-rel", "release")] }),
    ]);

    expect(summary(groups)).toEqual([{ id: "t-rel", name: "release", notes: ["n1"] }]);
  });
});
