import { useRef, useState, type FormEvent } from "react";
import { TextInput } from "../components/ui/text-input";
import { useCreateNoteMutation } from "../lib/note-mutations";
import { browserTimeZone } from "../lib/time-zone";

export function NoteCaptureForm() {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const create = useCreateNoteMutation();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (text.trim() === "") return;

    const submitted = text;
    setError(null);
    setText("");
    inputRef.current?.focus();

    // mutateAsync rather than mutate(…, { onError }): per-call mutate callbacks only
    // fire for the latest call, so an earlier failed capture would be silently lost.
    create.mutateAsync({ text: submitted, timeZone: browserTimeZone() }).catch((caught: Error) => {
      if (inputRef.current?.value === "") {
        setText(submitted);
        setError(`Couldn't save note: ${caught.message}`);
      } else {
        setError(`Couldn't save note "${submitted}": ${caught.message}`);
      }
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <TextInput
        ref={inputRef}
        aria-label="New note"
        placeholder="Type a note, press Enter"
        autoFocus
        value={text}
        onChange={(event) => setText(event.target.value)}
        className="w-full"
      />
      {error && (
        <p role="alert" className="text-sm text-pop">
          {error}
        </p>
      )}
    </form>
  );
}
