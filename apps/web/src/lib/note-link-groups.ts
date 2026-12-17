import type { WireDate } from "./note-groups";

export interface LinkedName {
  id: string;
  name: string;
}

export interface LinkGroupableNote {
  completedAt: WireDate | null;
  dueDate: WireDate | null;
  people: readonly LinkedName[];
  topics: readonly LinkedName[];
}

export interface LinkGroup<T> {
  id: string;
  name: string;
  notes: T[];
}

// Same code-unit comparison as the server's name ordering, so the result doesn't depend
// on the runtime locale.
function sortKey(name: string): string {
  return name.normalize("NFC").toLowerCase();
}

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function byOpenCountThenName<T>(a: LinkGroup<T>, b: LinkGroup<T>): number {
  return (
    b.notes.length - a.notes.length ||
    compareStrings(sortKey(a.name), sortKey(b.name)) ||
    compareStrings(a.id, b.id)
  );
}

// Dated notes first, soonest first; undated notes keep their input order (stable sort).
function byDueDateThenInputOrder(a: LinkGroupableNote, b: LinkGroupableNote): number {
  if (a.dueDate == null || b.dueDate == null) {
    return Number(a.dueDate == null) - Number(b.dueDate == null);
  }
  return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
}

function groupByLink<T extends LinkGroupableNote>(
  notes: readonly T[],
  linksOf: (note: T) => readonly LinkedName[],
): LinkGroup<T>[] {
  const groups = new Map<string, LinkGroup<T>>();

  for (const note of notes) {
    if (note.completedAt != null) continue;
    for (const link of linksOf(note)) {
      let group = groups.get(link.id);
      if (!group) {
        group = { id: link.id, name: link.name, notes: [] };
        groups.set(link.id, group);
      }
      if (!group.notes.includes(note)) group.notes.push(note);
    }
  }

  const result = [...groups.values()];
  for (const group of result) group.notes.sort(byDueDateThenInputOrder);
  return result.sort(byOpenCountThenName);
}

export function groupNotesByPerson<T extends LinkGroupableNote>(
  notes: readonly T[],
): LinkGroup<T>[] {
  return groupByLink(notes, (note) => note.people);
}

export function groupNotesByTopic<T extends LinkGroupableNote>(
  notes: readonly T[],
): LinkGroup<T>[] {
  return groupByLink(notes, (note) => note.topics);
}
