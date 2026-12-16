import { useQuery } from "@tanstack/react-query";
import { useTRPC, type Note } from "../trpc";
import { Section } from "../components/ui/section";
import { Disclosure } from "../components/ui/disclosure";
import { LoadingState } from "../components/ui/loading-state";
import { EmptyState } from "../components/ui/empty-state";
import { groupNotes, NOTE_GROUPS, type NoteGroupKey } from "../lib/note-groups";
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

export function NotesPage() {
  const trpc = useTRPC();
  const { data, isLoading, isError } = useQuery(trpc.notes.list.queryOptions());
  const notes = data ?? [];
  const groups = groupNotes(notes, new Date());

  return (
    <div className="space-y-8">
      <NoteCaptureForm />
      {isLoading && <LoadingState label="Loading notes…" />}
      {isError && <p>Something went wrong loading notes.</p>}
      {!isLoading && !isError && notes.length === 0 && <EmptyState title="No notes yet" />}
      {NOTE_GROUPS.filter(({ key }) => groups[key].length > 0).map(({ key, label }) => {
        const title = `${label} (${groups[key].length})`;
        const list = <NoteList notes={groups[key]} />;
        return COLLAPSED_GROUPS.includes(key) ? (
          <Disclosure key={key} title={title}>
            {list}
          </Disclosure>
        ) : (
          <Section key={key} title={title}>
            {list}
          </Section>
        );
      })}
    </div>
  );
}
