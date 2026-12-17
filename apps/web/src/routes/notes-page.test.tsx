import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { NotesPage } from "./notes-page";
import { fakeNotesServer, makeNote, renderWithTrpc, type WireNote } from "./notes-test-harness";

// Wednesday 2026-12-16 10:00 local.
const NOW = new Date(2026, 11, 16, 10, 0);

function local(...args: [number, number, number, number?, number?]) {
  return new Date(...(args as [number, number, number, number, number])).toISOString();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function renderPage(notes: WireNote[], options?: Parameters<typeof fakeNotesServer>[1]) {
  const server = fakeNotesServer(notes, options);
  renderWithTrpc(<NotesPage />, server.fetchImpl);
  return server;
}

function group(name: RegExp) {
  return screen.getByRole("region", { name });
}

function disclosureContent(name: RegExp) {
  const toggle = screen.getByRole("button", { name });
  return document.getElementById(toggle.getAttribute("aria-controls") ?? "") as HTMLElement;
}

const overdue = makeNote({ id: "o", text: "file taxes", dueDate: local(2026, 11, 14, 12) });
const today = makeNote({ id: "t", text: "call Bob", dueDate: local(2026, 11, 16, 12) });
const thisWeek = makeNote({ id: "w", text: "review PR", dueDate: local(2026, 11, 18, 12) });
const later = makeNote({ id: "l", text: "plan trip", dueDate: local(2027, 0, 20, 12) });
const undated = makeNote({ id: "u", text: "idea: dark mode" });
const older = makeNote({ id: "old", text: "stale idea", updatedAt: local(2026, 10, 1) });
const done = makeNote({ id: "d", text: "bought milk", completedAt: local(2026, 11, 15) });

describe("NotesPage", () => {
  describe("grouping (P1)", () => {
    it("renders each note under its group heading, in group order", async () => {
      renderPage([later, undated, today, overdue, thisWeek]);

      await screen.findByText("file taxes");

      expect(within(group(/^Overdue/)).getByText("file taxes")).toBeInTheDocument();
      expect(within(group(/^Today/)).getByText("call Bob")).toBeInTheDocument();
      expect(within(group(/^This week/)).getByText("review PR")).toBeInTheDocument();
      expect(within(group(/^Later/)).getByText("plan trip")).toBeInTheDocument();
      expect(within(group(/^Undated/)).getByText("idea: dark mode")).toBeInTheDocument();

      expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
        "Overdue (1)",
        "Today (1)",
        "This week (1)",
        "Later (1)",
        "Undated (1)",
      ]);
    });

    it("hides empty groups", async () => {
      renderPage([today]);

      await screen.findByText("call Bob");

      expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
        "Today (1)",
      ]);
    });
  });

  describe("collapsed sections (P2)", () => {
    it("renders Older and Done collapsed, and expands them on click", async () => {
      renderPage([undated, older, done]);

      const olderToggle = await screen.findByRole("button", { name: "Older (1)" });
      const doneToggle = screen.getByRole("button", { name: "Done (1)" });
      expect(olderToggle).toHaveAttribute("aria-expanded", "false");
      expect(doneToggle).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByText("stale idea")).not.toBeInTheDocument();
      expect(screen.queryByText("bought milk")).not.toBeInTheDocument();

      fireEvent.click(olderToggle);
      fireEvent.click(doneToggle);

      expect(within(disclosureContent(/^Older/)).getByText("stale idea")).toBeInTheDocument();
      expect(within(disclosureContent(/^Done/)).getByText("bought milk")).toBeInTheDocument();
    });

    it("omits Older and Done when they are empty", async () => {
      renderPage([undated]);

      await screen.findByText("idea: dark mode");

      expect(screen.queryByRole("button", { name: /^Older/ })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^Done/ })).not.toBeInTheDocument();
    });
  });

  it("moves a note to Done when completed and back when un-completed (P3)", async () => {
    const server = renderPage([today, undated]);

    await screen.findByText("call Bob");
    fireEvent.click(within(group(/^Today/)).getByRole("checkbox", { name: "Complete note" }));

    const doneToggle = await screen.findByRole("button", { name: "Done (1)" });
    expect(server.callsTo("notes.setCompleted")).toEqual([{ id: "t", completed: true }]);
    expect(screen.queryByRole("region", { name: /^Today/ })).not.toBeInTheDocument();

    fireEvent.click(doneToggle);
    fireEvent.click(
      within(disclosureContent(/^Done/)).getByRole("checkbox", { name: "Mark note as not done" }),
    );

    await waitFor(() =>
      expect(within(group(/^Today/)).getByText("call Bob")).toBeInTheDocument(),
    );
    expect(server.callsTo("notes.setCompleted")).toEqual([
      { id: "t", completed: true },
      { id: "t", completed: false },
    ]);
    expect(screen.queryByRole("button", { name: /^Done/ })).not.toBeInTheDocument();
  });

  it("regroups a note after an inline edit changes its due date (P4)", async () => {
    const server = renderPage([undated], {
      extract: (text) =>
        text.includes("friday") ? { dueDate: local(2026, 11, 18, 12), dueDateHasTime: false } : {},
    });

    fireEvent.click(await screen.findByRole("button", { name: "idea: dark mode" }));
    const input = screen.getByLabelText("Edit note");
    fireEvent.change(input, { target: { value: "idea: dark mode friday" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() =>
      expect(within(group(/^This week/)).getByText("idea: dark mode friday")).toBeInTheDocument(),
    );
    expect(screen.queryByRole("region", { name: /^Undated/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Edit note")).not.toBeInTheDocument();
    expect(server.callsTo("notes.update")).toEqual([
      {
        id: "u",
        text: "idea: dark mode friday",
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
    ]);
  });

  it("shows the saved text, not the stale one, as soon as the editor closes", async () => {
    renderPage([undated]);

    fireEvent.click(await screen.findByRole("button", { name: "idea: dark mode" }));
    const input = screen.getByLabelText("Edit note");
    fireEvent.change(input, { target: { value: "idea: light mode" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(screen.queryByLabelText("Edit note")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "idea: light mode" })).toBeInTheDocument();
    expect(screen.queryByText("idea: dark mode")).not.toBeInTheDocument();
  });

  it("shows a captured note in the list once it is saved", async () => {
    renderPage([], {
      extract: (text) => (text.includes("today") ? { dueDate: local(2026, 11, 16, 12) } : {}),
    });
    await screen.findByText(/no notes yet/i);

    const input = screen.getByLabelText("New note");
    fireEvent.change(input, { target: { value: "call Bob today" } });
    fireEvent.submit(input.closest("form")!);

    await waitFor(() =>
      expect(within(group(/^Today/)).getByText("call Bob today")).toBeInTheDocument(),
    );
  });

  describe("states (P7)", () => {
    it("shows a loading state with the capture input", () => {
      const pendingFetch = vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch;
      renderWithTrpc(<NotesPage />, pendingFetch);

      expect(screen.getByText(/loading notes/i)).toBeInTheDocument();
      expect(screen.getByLabelText("New note")).toBeInTheDocument();
    });

    it("shows an error state with the capture input", async () => {
      const failingFetch = vi.fn(() =>
        Promise.reject(new Error("network error")),
      ) as unknown as typeof fetch;
      renderWithTrpc(<NotesPage />, failingFetch);

      expect(await screen.findByText(/something went wrong loading notes/i)).toBeInTheDocument();
      expect(screen.getByLabelText("New note")).toBeInTheDocument();
      expect(screen.queryByText(/no notes yet/i)).not.toBeInTheDocument();
    });

    it("shows an empty state with the capture input", async () => {
      renderPage([]);

      expect(await screen.findByText(/no notes yet/i)).toBeInTheDocument();
      expect(screen.getByLabelText("New note")).toBeInTheDocument();
      expect(screen.queryByText(/loading notes/i)).not.toBeInTheDocument();
    });

    it("does not show the empty state when only completed notes exist", async () => {
      renderPage([done]);

      await screen.findByRole("button", { name: "Done (1)" });

      expect(screen.queryByText(/no notes yet/i)).not.toBeInTheDocument();
    });
  });
});
