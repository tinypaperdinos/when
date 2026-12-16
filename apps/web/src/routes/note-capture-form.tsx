import { useRef, useState, type FormEvent } from "react";
import { TextInput } from "../components/ui/text-input";
import { useCreateNoteMutation } from "../lib/note-mutations";

export function NoteCaptureForm() {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const create = useCreateNoteMutation();

  // TextInput doesn't forward refs, so the input is reached through its form.
  function captureInput() {
    return formRef.current?.elements.namedItem("text") as HTMLInputElement | null | undefined;
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (text.trim() === "") return;

    const submitted = text;
    setError(null);
    setText("");
    captureInput()?.focus();

    // mutateAsync rather than mutate(…, { onError }): per-call mutate callbacks only
    // fire for the latest call, so an earlier failed capture would be silently lost.
    create.mutateAsync({ text: submitted }).catch((caught: Error) => {
      if (captureInput()?.value === "") {
        setText(submitted);
        setError(`Couldn't save note: ${caught.message}`);
      } else {
        setError(`Couldn't save note "${submitted}": ${caught.message}`);
      }
    });
  }

  return (
    <form ref={formRef} onSubmit={handleSubmit} className="space-y-2">
      <TextInput
        name="text"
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
