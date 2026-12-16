import { useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";

export interface InlineEditSaveCallbacks {
  onSuccess: () => void;
  onError: (message: string) => void;
}

export interface UseInlineEditOptions {
  text: string;
  onSave: (draft: string, callbacks: InlineEditSaveCallbacks) => void;
}

export function useInlineEdit({ text, onSave }: UseInlineEditOptions) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);
  const [error, setError] = useState<string | null>(null);
  // A ref, not state: browsers can fire `blur` while the input unmounts after Escape or
  // a successful save, and that handler runs with a stale closure that must still see
  // the session as closed so it doesn't save a discarded draft or save twice.
  const sessionClosedRef = useRef(true);

  function start() {
    sessionClosedRef.current = false;
    setDraft(text);
    setError(null);
    setEditing(true);
  }

  function close() {
    setEditing(false);
    setError(null);
  }

  function commit() {
    if (sessionClosedRef.current) return;
    sessionClosedRef.current = true;

    if (draft.trim() === "" || draft === text) {
      close();
      return;
    }

    onSave(draft, {
      onSuccess: close,
      onError: (message) => {
        sessionClosedRef.current = false;
        setError(message);
      },
    });
  }

  function cancel() {
    sessionClosedRef.current = true;
    close();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      commit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      cancel();
    }
  }

  return {
    editing,
    draft,
    error,
    start,
    inputProps: {
      value: draft,
      onChange: (event: ChangeEvent<HTMLInputElement>) => setDraft(event.target.value),
      onKeyDown,
      onBlur: commit,
    },
  };
}
