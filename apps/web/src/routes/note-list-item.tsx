import { useState } from "react";
import type { Note } from "../trpc";
import { Badge } from "../components/ui/badge";
import { Card } from "../components/ui/card";
import { Checkbox } from "../components/ui/checkbox";
import { TextInput } from "../components/ui/text-input";
import { cn } from "../lib/cn";
import { formatNoteDueDate } from "../lib/note-due-date-format";
import { useSetNoteCompletedMutation, useUpdateNoteMutation } from "../lib/note-mutations";
import { browserTimeZone } from "../lib/time-zone";
import { useInlineEdit } from "../lib/use-inline-edit";

export function NoteListItem({ note }: { note: Note }) {
  const update = useUpdateNoteMutation();
  const setCompleted = useSetNoteCompletedMutation();
  // Shown until the refetched list lands, and blocks a second click from sending a
  // duplicate request in the meantime.
  const [pendingCompleted, setPendingCompleted] = useState<boolean | null>(null);
  const {
    editing,
    error: editError,
    start: startEditing,
    triggerRef,
    inputProps,
  } = useInlineEdit({
    text: note.text,
    onSave: (draft, { onSuccess, onError }) =>
      update.mutate(
        { id: note.id, text: draft, timeZone: browserTimeZone() },
        { onSuccess, onError: (error) => onError(error.message) },
      ),
  });

  const completed = note.completedAt != null;
  const hasBadges = note.dueDate != null || note.people.length > 0 || note.topics.length > 0;

  return (
    <li>
      <Card padding="sm" className="flex items-start gap-3">
        {/* The note text is deliberately not the checkbox label: clicking it edits. */}
        <Checkbox
          aria-label={completed ? "Mark note as not done" : "Complete note"}
          checked={pendingCompleted ?? completed}
          onChange={(event) => {
            if (pendingCompleted !== null) return;
            setPendingCompleted(event.target.checked);
            setCompleted.mutate(
              { id: note.id, completed: event.target.checked },
              { onSettled: () => setPendingCompleted(null) },
            );
          }}
          className="mt-0.5"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {editing ? (
            <TextInput aria-label="Edit note" size="sm" autoFocus {...inputProps} />
          ) : (
            <button
              ref={triggerRef}
              type="button"
              onClick={startEditing}
              className={cn(
                "text-left whitespace-pre-wrap break-words",
                "focus-visible:outline-none focus-visible:outline-dashed focus-visible:outline-2",
                "focus-visible:outline-offset-2 focus-visible:outline-accent",
                completed && "line-through text-ink/60",
              )}
            >
              {note.text}
            </button>
          )}
          {hasBadges && (
            <div role="group" aria-label="Extracted details" className="flex flex-wrap gap-2">
              {note.dueDate != null && (
                <Badge variant="neutral">
                  {formatNoteDueDate(note.dueDate, note.dueDateHasTime)}
                </Badge>
              )}
              {note.people.map((person) => (
                <Badge key={person.id} variant="accent" casing="preserve">
                  @{person.name}
                </Badge>
              ))}
              {note.topics.map((topic) => (
                <Badge key={topic.id} casing="preserve">
                  #{topic.name}
                </Badge>
              ))}
            </div>
          )}
          {editError && (
            <p role="alert" className="text-sm text-pop">
              Couldn&apos;t save note: {editError}
            </p>
          )}
          {setCompleted.isError && (
            <p role="alert" className="text-sm text-pop">
              Couldn&apos;t update note: {setCompleted.error.message}
            </p>
          )}
        </div>
      </Card>
    </li>
  );
}
