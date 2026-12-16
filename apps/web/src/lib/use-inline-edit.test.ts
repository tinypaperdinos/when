import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { ChangeEvent, KeyboardEvent } from "react";
import { useInlineEdit, type InlineEditSaveCallbacks } from "./use-inline-edit";

afterEach(() => {
  cleanup();
});

function key(name: string) {
  return { key: name, preventDefault: vi.fn() } as unknown as KeyboardEvent<HTMLInputElement>;
}

function change(value: string) {
  return { target: { value } } as unknown as ChangeEvent<HTMLInputElement>;
}

function setup(text = "buy milk") {
  const saves: { draft: string; callbacks: InlineEditSaveCallbacks }[] = [];
  const onSave = vi.fn((draft: string, callbacks: InlineEditSaveCallbacks) => {
    saves.push({ draft, callbacks });
  });
  const hook = renderHook(() => useInlineEdit({ text, onSave }));
  return { ...hook, onSave, saves };
}

function startAndType(result: ReturnType<typeof setup>["result"], value: string) {
  act(() => result.current.start());
  act(() => result.current.inputProps.onChange(change(value)));
}

describe("useInlineEdit", () => {
  it("starts with edit mode off and the draft seeded from the text", () => {
    const { result } = setup();

    expect(result.current.editing).toBe(false);

    act(() => result.current.start());

    expect(result.current.editing).toBe(true);
    expect(result.current.draft).toBe("buy milk");
    expect(result.current.inputProps.value).toBe("buy milk");
  });

  it("saves the changed draft on Enter and ends edit mode on success", () => {
    const { result, onSave, saves } = setup();
    startAndType(result, "buy oat milk");

    act(() => result.current.inputProps.onKeyDown(key("Enter")));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(saves[0].draft).toBe("buy oat milk");
    expect(result.current.editing).toBe(true);

    act(() => saves[0].callbacks.onSuccess());

    expect(result.current.editing).toBe(false);
  });

  it("saves the changed draft on blur", () => {
    const { result, onSave } = setup();
    startAndType(result, "buy oat milk");

    act(() => result.current.inputProps.onBlur());

    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("ends edit mode without saving when the draft is unchanged", () => {
    const { result, onSave } = setup();
    act(() => result.current.start());

    act(() => result.current.inputProps.onKeyDown(key("Enter")));

    expect(onSave).not.toHaveBeenCalled();
    expect(result.current.editing).toBe(false);
  });

  it("ends edit mode without saving when the draft is blank", () => {
    const { result, onSave } = setup();
    startAndType(result, "   ");

    act(() => result.current.inputProps.onBlur());

    expect(onSave).not.toHaveBeenCalled();
    expect(result.current.editing).toBe(false);
  });

  it("cancels on Escape without saving and resets the draft on the next start", () => {
    const { result, onSave } = setup();
    startAndType(result, "discard me");
    const escape = key("Escape");

    act(() => result.current.inputProps.onKeyDown(escape));

    expect(escape.preventDefault).toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
    expect(result.current.editing).toBe(false);

    act(() => result.current.start());
    expect(result.current.draft).toBe("buy milk");
  });

  it("keeps the draft and exposes the error on failure, and clears it on success", () => {
    const { result, saves } = setup();
    startAndType(result, "buy oat milk");
    act(() => result.current.inputProps.onKeyDown(key("Enter")));

    act(() => saves[0].callbacks.onError("server down"));

    expect(result.current.editing).toBe(true);
    expect(result.current.draft).toBe("buy oat milk");
    expect(result.current.error).toBe("server down");

    act(() => result.current.inputProps.onKeyDown(key("Enter")));
    act(() => saves[1].callbacks.onSuccess());

    expect(result.current.error).toBeNull();
    expect(result.current.editing).toBe(false);
  });

  // The cases below call handlers from one captured `inputProps` with no re-render in
  // between, reproducing the stale closure a browser's blur-on-unmount runs with (P4b).
  describe("session-closed guard", () => {
    it("ignores a blur after Escape", () => {
      const { result, onSave } = setup();
      startAndType(result, "discard me");
      const handlers = result.current.inputProps;

      act(() => handlers.onKeyDown(key("Escape")));
      act(() => handlers.onBlur());

      expect(onSave).not.toHaveBeenCalled();
    });

    it("ignores a blur after a successful save", () => {
      const { result, onSave, saves } = setup();
      startAndType(result, "buy oat milk");
      const handlers = result.current.inputProps;

      act(() => handlers.onKeyDown(key("Enter")));
      act(() => saves[0].callbacks.onSuccess());
      act(() => handlers.onBlur());

      expect(onSave).toHaveBeenCalledTimes(1);
    });

    it("ignores a blur while the save is still in flight", () => {
      const { result, onSave } = setup();
      startAndType(result, "buy oat milk");
      const handlers = result.current.inputProps;

      act(() => handlers.onKeyDown(key("Enter")));
      act(() => handlers.onBlur());

      expect(onSave).toHaveBeenCalledTimes(1);
    });

    it("reopens the session after an error so Enter retries", () => {
      const { result, onSave, saves } = setup();
      startAndType(result, "buy oat milk");
      const handlers = result.current.inputProps;

      act(() => handlers.onKeyDown(key("Enter")));
      act(() => saves[0].callbacks.onError("x"));
      act(() => handlers.onKeyDown(key("Enter")));

      expect(onSave).toHaveBeenCalledTimes(2);
    });
  });
});
