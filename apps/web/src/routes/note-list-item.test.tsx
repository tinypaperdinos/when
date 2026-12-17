import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { formatNoteDueDate } from "../lib/note-due-date-format";
import { NoteListItem } from "./note-list-item";
import { asNote, fakeNotesServer, makeNote, renderWithTrpc, type WireNote } from "./notes-test-harness";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderItem(note: WireNote) {
  const server = fakeNotesServer([note]);
  const view = renderWithTrpc(
    <ul>
      <NoteListItem note={asNote(note)} />
    </ul>,
    server.fetchImpl,
  );
  return { server, ...view };
}

const plainNote = makeNote({ id: "n1", text: "buy milk" });

function editInput() {
  return screen.getByLabelText("Edit note") as HTMLInputElement;
}

function openEditor(text = "buy milk") {
  fireEvent.click(screen.getByRole("button", { name: text }));
}

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 20));
}

describe("NoteListItem", () => {
  describe("display", () => {
    it("renders the text and an unchecked complete checkbox for an open note", () => {
      renderItem(plainNote);

      expect(screen.getByRole("button", { name: "buy milk" })).not.toHaveClass("line-through");
      expect(screen.getByRole("checkbox", { name: "Complete note" })).not.toBeChecked();
    });

    it("renders a completed note checked and struck through", () => {
      renderItem(makeNote({ id: "n1", text: "buy milk", completedAt: new Date().toISOString() }));

      expect(screen.getByRole("checkbox", { name: "Mark note as not done" })).toBeChecked();
      expect(screen.getByRole("button", { name: "buy milk" })).toHaveClass("line-through");
    });

    it("renders date, person and topic badges, keeping name casing (P6)", () => {
      const dueDate = new Date(2026, 11, 18, 14, 0).toISOString();
      renderItem(
        makeNote({
          id: "n1",
          text: "sync with @Alice on #ProjectX friday 2pm",
          dueDate,
          dueDateHasTime: true,
          people: [{ id: "p1", name: "Alice", source: "rule" }],
          topics: [{ id: "t1", name: "ProjectX", source: "rule" }],
        }),
      );

      const badges = screen.getByRole("group", { name: "Extracted details" });
      expect(within(badges).getByText(formatNoteDueDate(dueDate, true))).toHaveClass("uppercase");
      expect(screen.getByText("@Alice")).not.toHaveClass("uppercase");
      expect(screen.getByText("#ProjectX")).not.toHaveClass("uppercase");
    });

    it("renders no badge row when nothing was extracted (P6)", () => {
      renderItem(plainNote);

      expect(screen.queryByRole("group", { name: "Extracted details" })).not.toBeInTheDocument();
    });
  });

  describe("completion", () => {
    it("sends setCompleted when the checkbox is clicked", async () => {
      const { server } = renderItem(plainNote);

      fireEvent.click(screen.getByRole("checkbox", { name: "Complete note" }));

      await waitFor(() =>
        expect(server.callsTo("notes.setCompleted")).toEqual([{ id: "n1", completed: true }]),
      );
    });

    it("sends completed: false for a completed note", async () => {
      const { server } = renderItem(
        makeNote({ id: "n1", text: "buy milk", completedAt: new Date().toISOString() }),
      );

      fireEvent.click(screen.getByRole("checkbox", { name: "Mark note as not done" }));

      await waitFor(() =>
        expect(server.callsTo("notes.setCompleted")).toEqual([{ id: "n1", completed: false }]),
      );
    });

    it("shows an error when setCompleted fails", async () => {
      const { server } = renderItem(plainNote);
      server.failNext("notes.setCompleted", "server down");

      fireEvent.click(screen.getByRole("checkbox", { name: "Complete note" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Couldn't update note: server down",
      );
    });

    it("ticks at once and ignores a second click while the first is pending", async () => {
      const { server } = renderItem(plainNote);
      const checkbox = screen.getByRole("checkbox", { name: "Complete note" });

      fireEvent.click(checkbox);
      expect(checkbox).toBeChecked();
      fireEvent.click(checkbox);
      expect(checkbox).toBeChecked();

      await settle();
      expect(server.callsTo("notes.setCompleted")).toEqual([{ id: "n1", completed: true }]);
    });

    it("unticks again when setCompleted fails", async () => {
      const { server } = renderItem(plainNote);
      server.failNext("notes.setCompleted", "server down");

      fireEvent.click(screen.getByRole("checkbox", { name: "Complete note" }));

      await screen.findByRole("alert");
      expect(screen.getByRole("checkbox", { name: "Complete note" })).not.toBeChecked();
    });

    it("does not enter edit mode when the checkbox is clicked (P5)", async () => {
      renderItem(plainNote);

      fireEvent.click(screen.getByRole("checkbox", { name: "Complete note" }));

      expect(screen.queryByLabelText("Edit note")).not.toBeInTheDocument();
    });
  });

  describe("inline edit (P4)", () => {
    it("opens a focused editor prefilled with the text, without toggling the checkbox (P5)", async () => {
      const { server } = renderItem(plainNote);

      openEditor();

      expect(editInput().value).toBe("buy milk");
      expect(document.activeElement).toBe(editInput());
      expect(screen.getByRole("checkbox", { name: "Complete note" })).not.toBeChecked();
      await settle();
      expect(server.callsTo("notes.setCompleted")).toEqual([]);
    });

    it("saves the new text on Enter", async () => {
      const { server } = renderItem(plainNote);
      openEditor();

      fireEvent.change(editInput(), { target: { value: "buy oat milk" } });
      fireEvent.keyDown(editInput(), { key: "Enter" });

      await waitFor(() =>
        expect(server.callsTo("notes.update")).toEqual([
          {
            id: "n1",
            text: "buy oat milk",
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          },
        ]),
      );
      await waitFor(() => expect(screen.queryByLabelText("Edit note")).not.toBeInTheDocument());
    });

    it("saves on blur, and a blur after Enter does not send a second request", async () => {
      const { server } = renderItem(plainNote);
      openEditor();
      fireEvent.change(editInput(), { target: { value: "buy oat milk" } });

      fireEvent.keyDown(editInput(), { key: "Enter" });
      fireEvent.blur(editInput());

      await settle();
      expect(server.callsTo("notes.update")).toHaveLength(1);
    });

    it("saves on blur alone", async () => {
      const { server } = renderItem(plainNote);
      openEditor();
      fireEvent.change(editInput(), { target: { value: "buy oat milk" } });

      fireEvent.blur(editInput());

      await waitFor(() => expect(server.callsTo("notes.update")).toHaveLength(1));
    });

    it("cancels on Escape without a request and shows the original text", async () => {
      const { server } = renderItem(plainNote);
      openEditor();
      fireEvent.change(editInput(), { target: { value: "discard me" } });

      fireEvent.keyDown(editInput(), { key: "Escape" });

      expect(screen.queryByLabelText("Edit note")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "buy milk" })).toBeInTheDocument();
      await settle();
      expect(server.callsTo("notes.update")).toEqual([]);
    });

    it("sends no request for unchanged text", async () => {
      const { server } = renderItem(plainNote);
      openEditor();

      fireEvent.keyDown(editInput(), { key: "Enter" });

      expect(screen.queryByLabelText("Edit note")).not.toBeInTheDocument();
      await settle();
      expect(server.callsTo("notes.update")).toEqual([]);
    });

    it("sends no request for blank text and restores the original", async () => {
      const { server } = renderItem(plainNote);
      openEditor();
      fireEvent.change(editInput(), { target: { value: "   " } });

      fireEvent.keyDown(editInput(), { key: "Enter" });

      expect(screen.getByRole("button", { name: "buy milk" })).toBeInTheDocument();
      await settle();
      expect(server.callsTo("notes.update")).toEqual([]);
    });

    it("returns focus to the note text after Escape", () => {
      renderItem(plainNote);
      openEditor();

      fireEvent.keyDown(editInput(), { key: "Escape" });

      expect(document.activeElement).toBe(screen.getByRole("button", { name: "buy milk" }));
    });

    it("returns focus to the note text after Enter with unchanged text", () => {
      renderItem(plainNote);
      openEditor();

      fireEvent.keyDown(editInput(), { key: "Enter" });

      expect(document.activeElement).toBe(screen.getByRole("button", { name: "buy milk" }));
    });

    it("returns focus to the note text after a successful save on Enter", async () => {
      renderItem(plainNote);
      openEditor();
      fireEvent.change(editInput(), { target: { value: "buy oat milk" } });

      fireEvent.keyDown(editInput(), { key: "Enter" });

      await waitFor(() => expect(screen.queryByLabelText("Edit note")).not.toBeInTheDocument());
      expect(document.activeElement).toBe(screen.getByRole("button", { name: /milk/ }));
    });

    it("leaves focus where the user moved it when a blur saves", async () => {
      const { server } = renderItem(plainNote);
      openEditor();
      fireEvent.change(editInput(), { target: { value: "buy oat milk" } });
      const checkbox = screen.getByRole("checkbox", { name: "Complete note" });

      checkbox.focus();

      await waitFor(() => expect(server.callsTo("notes.update")).toHaveLength(1));
      await waitFor(() => expect(screen.queryByLabelText("Edit note")).not.toBeInTheDocument());
      expect(document.activeElement).toBe(checkbox);
    });

    it("keeps the editor open with an error on failure, and Enter retries", async () => {
      const { server } = renderItem(plainNote);
      server.failNext("notes.update", "server down");
      openEditor();
      fireEvent.change(editInput(), { target: { value: "buy oat milk" } });

      fireEvent.keyDown(editInput(), { key: "Enter" });

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Couldn't save note: server down",
      );
      expect(editInput().value).toBe("buy oat milk");

      fireEvent.keyDown(editInput(), { key: "Enter" });

      await waitFor(() => expect(server.callsTo("notes.update")).toHaveLength(2));
      await waitFor(() => expect(screen.queryByLabelText("Edit note")).not.toBeInTheDocument());
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });
});
