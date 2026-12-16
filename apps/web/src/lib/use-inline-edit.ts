import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";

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
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // Only when the editor still had focus as it closed (Escape, Enter); a save started
  // by blurring must not pull focus back from wherever the user went.
  const returnFocusRef = useRef(false);

  useEffect(() => {
    if (!editing && returnFocusRef.current) {
      returnFocusRef.current = false;
      triggerRef.current?.focus();
    }
  }, [editing]);

  function start() {
    sessionClosedRef.current = false;
    setDraft(text);
    setError(null);
    setEditing(true);
  }

  function close() {
    returnFocusRef.current = document.activeElement === inputRef.current;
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
    triggerRef,
    inputProps: {
      ref: inputRef,
      value: draft,
      onChange: (event: ChangeEvent<HTMLInputElement>) => setDraft(event.target.value),
      onKeyDown,
      onBlur: commit,
    },
  };
}
