import { useQuery } from "@tanstack/react-query";
import { useTRPC, type Note } from "../trpc";
import { Section } from "../components/ui/section";
import { Disclosure } from "../components/ui/disclosure";
import { LoadingState } from "../components/ui/loading-state";
import { EmptyState } from "../components/ui/empty-state";
import { groupNotes, NOTE_GROUPS, type NoteGroupKey } from "../lib/note-groups";
import { groupNotesByPerson, groupNotesByTopic, type LinkGroup } from "../lib/note-link-groups";
import { NoteCaptureForm } from "./note-capture-form";
import { NoteListItem } from "./note-list-item";

const COLLAPSED_GROUPS: readonly NoteGroupKey[] = ["older", "done"];

function NoteList({ notes }: { notes: Note[] }) {
  return (
    <ul className="space-y-3">
      {notes.map((note) => (
        <NoteListItem key={note.id} note={note} />
      ))}
    </ul>
  );
}

function TimeColumn({ notes }: { notes: Note[] }) {
  const groups = groupNotes(notes, new Date());

  return (
    <Section title="Time">
      {NOTE_GROUPS.filter(({ key }) => groups[key].length > 0).map(({ key, label }) => {
        const title = `${label} (${groups[key].length})`;
        const list = <NoteList notes={groups[key]} />;
        return COLLAPSED_GROUPS.includes(key) ? (
          <Disclosure key={key} title={title} headingLevel={3}>
            {list}
          </Disclosure>
        ) : (
          <Section key={key} title={title} headingLevel={3}>
            {list}
          </Section>
        );
      })}
    </Section>
  );
}

function LinkColumn({
  title,
  sigil,
  groups,
  emptyHint,
}: {
  title: string;
  sigil: string;
  groups: LinkGroup<Note>[];
  emptyHint: string;
}) {
  return (
    <Section title={title}>
      {groups.length === 0 && <p className="text-sm text-ink/60">{emptyHint}</p>}
      {groups.map((group) => (
        <Section
          key={group.id}
          title={`${sigil}${group.name} (${group.notes.length})`}
          headingLevel={3}
        >
          <NoteList notes={group.notes} />
        </Section>
      ))}
    </Section>
  );
}

export function NotesPage() {
  const trpc = useTRPC();
  const { data, isLoading, isError } = useQuery(trpc.notes.list.queryOptions());
  const notes = data ?? [];

  return (
    <div className="space-y-8">
      <NoteCaptureForm />
      {isLoading && <LoadingState label="Loading notes…" />}
      {isError && <p>Something went wrong loading notes.</p>}
      {!isLoading && !isError && notes.length === 0 && <EmptyState title="No notes yet" />}
      {notes.length > 0 && (
        <div className="grid gap-8 lg:grid-cols-3">
          <TimeColumn notes={notes} />
          <LinkColumn
            title="People"
            sigil="@"
            groups={groupNotesByPerson(notes)}
            emptyHint="No open notes with @people"
          />
          <LinkColumn
            title="Topics"
            sigil="#"
            groups={groupNotesByTopic(notes)}
            emptyHint="No open notes with #topics"
          />
        </div>
      )}
    </div>
  );
}
