export const OLDER_AFTER_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

export type WireDate = string | Date;

export interface GroupableNote {
  dueDate: WireDate | null;
  dueDateHasTime: boolean;
  completedAt: WireDate | null;
  updatedAt: WireDate;
}

export type NoteGroupKey =
  | "overdue"
  | "today"
  | "thisWeek"
  | "later"
  | "undated"
  | "older"
  | "done";

export const NOTE_GROUPS: readonly { key: NoteGroupKey; label: string }[] = [
  { key: "overdue", label: "Overdue" },
  { key: "today", label: "Today" },
  { key: "thisWeek", label: "This week" },
  { key: "later", label: "Later" },
  { key: "undated", label: "Undated" },
  { key: "older", label: "Older" },
  { key: "done", label: "Done" },
];

function time(value: WireDate): number {
  return new Date(value).getTime();
}

function startOfLocalDay(date: Date, offsetDays = 0): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offsetDays);
}

// Weeks start on Monday, so the current week ends on the coming Sunday (today if
// today is Sunday).
function endOfLocalWeek(date: Date): Date {
  const daysUntilSunday = (7 - date.getDay()) % 7;
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + daysUntilSunday,
    23,
    59,
    59,
    999,
  );
}

function groupFor(note: GroupableNote, now: Date): NoteGroupKey {
  if (note.completedAt != null) return "done";

  if (note.dueDate == null) {
    const idleMs = now.getTime() - time(note.updatedAt);
    return idleMs > OLDER_AFTER_DAYS * DAY_MS ? "older" : "undated";
  }

  const due = time(note.dueDate);
  // Date-only due dates are stored at noon in the capturing zone, so they compare by
  // calendar day rather than by instant; otherwise "today" would turn overdue every
  // afternoon.
  const overdueBefore = note.dueDateHasTime ? now.getTime() : startOfLocalDay(now).getTime();
  if (due < overdueBefore) return "overdue";
  if (due < startOfLocalDay(now, 1).getTime()) return "today";
  if (due <= endOfLocalWeek(now).getTime()) return "thisWeek";
  return "later";
}

function byDueDateAscending(a: GroupableNote, b: GroupableNote): number {
  return time(a.dueDate!) - time(b.dueDate!);
}

function byCompletedAtDescending(a: GroupableNote, b: GroupableNote): number {
  return time(b.completedAt!) - time(a.completedAt!);
}

export function groupNotes<T extends GroupableNote>(
  notes: readonly T[],
  now: Date,
): Record<NoteGroupKey, T[]> {
  const groups: Record<NoteGroupKey, T[]> = {
    overdue: [],
    today: [],
    thisWeek: [],
    later: [],
    undated: [],
    older: [],
    done: [],
  };

  for (const note of notes) {
    groups[groupFor(note, now)].push(note);
  }

  groups.overdue.sort(byDueDateAscending);
  groups.today.sort(byDueDateAscending);
  groups.thisWeek.sort(byDueDateAscending);
  groups.later.sort(byDueDateAscending);
  groups.done.sort(byCompletedAtDescending);

  return groups;
}
