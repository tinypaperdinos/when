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

function column(name: RegExp) {
  return screen.getByRole("region", { name });
}

function findColumn(name: RegExp) {
  return screen.findByRole("region", { name });
}

function group(name: RegExp) {
  return within(column(/^Time$/)).getByRole("region", { name });
}

function groupHeadings(columnName: RegExp) {
  return within(column(columnName))
    .getAllByRole("heading", { level: 3 })
    .map((heading) => heading.textContent);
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

      expect(groupHeadings(/^Time$/)).toEqual([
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

      expect(groupHeadings(/^Time$/)).toEqual(["Today (1)"]);
    });
  });

  describe("collapsed sections (P2)", () => {
    it("renders Older and Done collapsed, and expands them on click", async () => {
      renderPage([undated, older, done]);

      const olderToggle = await screen.findByRole("button", { name: "Older (1)" });
      const doneToggle = screen.getByRole("button", { name: "Done (1)" });
      expect(groupHeadings(/^Time$/)).toEqual(["Undated (1)", "Older (1)", "Done (1)"]);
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

  describe("people and topics columns", () => {
    function link(id: string, name: string) {
      return { id, name, source: "rule" as const };
    }

    const B = link("p-b", "B");
    const C = link("p-c", "C");
    const release = link("t-release", "release");
    const linked = makeNote({
      id: "x",
      text: "discuss A with @B #release",
      dueDate: local(2026, 11, 16, 12),
      people: [B],
      topics: [release],
    });

    it("renders Time, People and Topics column headings in order", async () => {
      renderPage([undated]);

      await screen.findByText("idea: dark mode");

      expect(
        screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent),
      ).toEqual(["Time", "People", "Topics"]);
    });

    it("shows a note with @B and #release under Today, @B and #release", async () => {
      renderPage([linked]);

      within(await findColumn(/^People$/)).getByText("discuss A with @B #release");

      expect(within(group(/^Today/)).getByText(linked.text)).toBeInTheDocument();
      expect(
        within(within(column(/^People$/)).getByRole("region", { name: "@B (1)" })).getByText(
          linked.text,
        ),
      ).toBeInTheDocument();
      expect(
        within(
          within(column(/^Topics$/)).getByRole("region", { name: "#release (1)" }),
        ).getByText(linked.text),
      ).toBeInTheDocument();
      expect(screen.queryByText(/^No open notes with/)).not.toBeInTheDocument();
    });

    it.each([
      { from: "Time", scope: () => group(/^Today/) },
      { from: "People", scope: () => column(/^People$/) },
      { from: "Topics", scope: () => column(/^Topics$/) },
    ])(
      "completing from the $from column removes it from People/Topics and moves it to Done",
      async ({ scope }) => {
        const server = renderPage([linked, undated]);

        within(await findColumn(/^People$/)).getByText(linked.text);
        fireEvent.click(within(scope()).getByRole("checkbox", { name: "Complete note" }));

        await within(column(/^Time$/)).findByRole("button", { name: "Done (1)" });
        expect(server.callsTo("notes.setCompleted")).toEqual([{ id: "x", completed: true }]);
        expect(within(column(/^People$/)).queryByText(linked.text)).not.toBeInTheDocument();
        expect(within(column(/^Topics$/)).queryByText(linked.text)).not.toBeInTheDocument();
        expect(screen.queryByRole("region", { name: "@B (1)" })).not.toBeInTheDocument();
        expect(screen.queryByRole("region", { name: "#release (1)" })).not.toBeInTheDocument();
        expect(screen.queryByRole("region", { name: /^Today/ })).not.toBeInTheDocument();
      },
    );

    it("puts an un-completed note back into its People and Topics groups", async () => {
      const server = renderPage([linked]);

      within(await findColumn(/^People$/)).getByText(linked.text);
      fireEvent.click(
        within(column(/^People$/)).getByRole("checkbox", { name: "Complete note" }),
      );
      fireEvent.click(await within(column(/^Time$/)).findByRole("button", { name: "Done (1)" }));
      expect(screen.queryByRole("region", { name: "@B (1)" })).not.toBeInTheDocument();

      fireEvent.click(
        within(disclosureContent(/^Done/)).getByRole("checkbox", { name: "Mark note as not done" }),
      );

      await waitFor(() =>
        expect(
          within(column(/^People$/)).getByRole("region", { name: "@B (1)" }),
        ).toBeInTheDocument(),
      );
      expect(
        within(within(column(/^Topics$/)).getByRole("region", { name: "#release (1)" })).getByText(
          linked.text,
        ),
      ).toBeInTheDocument();
      expect(server.callsTo("notes.setCompleted")).toEqual([
        { id: "x", completed: true },
        { id: "x", completed: false },
      ]);
    });

    it("gives no group to a person or topic whose only note is completed", async () => {
      renderPage([
        makeNote({ id: "open", text: "ask @B", people: [B] }),
        makeNote({
          id: "closed",
          text: "pinged @C on #ops",
          completedAt: local(2026, 11, 15),
          people: [C],
          topics: [link("t-ops", "ops")],
        }),
      ]);

      within(await findColumn(/^People$/)).getByText("ask @B");

      expect(groupHeadings(/^People$/)).toEqual(["@B (1)"]);
      expect(within(column(/^People$/)).queryByText("pinged @C on #ops")).not.toBeInTheDocument();
      expect(within(column(/^Topics$/)).getByText("No open notes with #topics")).toBeInTheDocument();
    });

    it("lists a note with two people under both", async () => {
      renderPage([makeNote({ id: "n", text: "sync @B and @C", people: [B, C] })]);

      within(await findColumn(/^People$/)).getAllByText("sync @B and @C");

      for (const name of ["@B (1)", "@C (1)"]) {
        expect(
          within(within(column(/^People$/)).getByRole("region", { name })).getByText(
            "sync @B and @C",
          ),
        ).toBeInTheDocument();
      }
    });

    it("orders People groups by open-note count, then case-insensitive name", async () => {
      const zoe = link("p3", "zoe");
      renderPage([
        makeNote({ id: "n1", text: "one @zoe", people: [zoe] }),
        makeNote({ id: "n2", text: "@Bob too", people: [link("p1", "Bob")] }),
        makeNote({ id: "n3", text: "two @zoe", people: [zoe] }),
        makeNote({ id: "n4", text: "and @al", people: [link("p2", "al")] }),
      ]);

      within(await findColumn(/^People$/)).getByText("and @al");

      expect(groupHeadings(/^People$/)).toEqual(["@zoe (2)", "@al (1)", "@Bob (1)"]);
    });

    it("moves a note between People groups after an inline edit changes its person", async () => {
      const server = renderPage([makeNote({ id: "n", text: "ask @B", people: [B] })], {
        extract: (text) => ({ people: text.includes("@C") ? [C] : [] }),
      });

      fireEvent.click(within(await findColumn(/^People$/)).getByRole("button", { name: "ask @B" }));
      const input = within(column(/^People$/)).getByLabelText("Edit note");
      fireEvent.change(input, { target: { value: "ask @C" } });
      fireEvent.keyDown(input, { key: "Enter" });

      await waitFor(() =>
        expect(groupHeadings(/^People$/)).toEqual(["@C (1)"]),
      );
      expect(within(column(/^Time$/)).getByText("ask @C")).toBeInTheDocument();
      expect(screen.queryByText("ask @B")).not.toBeInTheDocument();
      expect(server.callsTo("notes.update")).toHaveLength(1);
    });

    it("falls back to the People hint after an edit removes the last @person", async () => {
      renderPage([makeNote({ id: "n", text: "ask @B", people: [B] })], {
        extract: () => ({ people: [] }),
      });

      fireEvent.click(within(await findColumn(/^People$/)).getByRole("button", { name: "ask @B" }));
      const input = within(column(/^People$/)).getByLabelText("Edit note");
      fireEvent.change(input, { target: { value: "ask Bob" } });
      fireEvent.keyDown(input, { key: "Enter" });

      await waitFor(() =>
        expect(
          within(column(/^People$/)).getByText("No open notes with @people"),
        ).toBeInTheDocument(),
      );
      expect(within(column(/^People$/)).queryByRole("heading", { level: 3 })).toBeNull();
      expect(within(column(/^Time$/)).getByText("ask Bob")).toBeInTheDocument();
    });

    it("moves a note between Topics groups after an inline edit from the Topics column", async () => {
      const ops = link("t-ops", "ops");
      const server = renderPage([linked], {
        extract: (text) => ({ topics: text.includes("#ops") ? [ops] : [] }),
      });

      fireEvent.click(
        within(await findColumn(/^Topics$/)).getByRole("button", { name: linked.text }),
      );
      const input = within(column(/^Topics$/)).getByLabelText("Edit note");
      fireEvent.change(input, { target: { value: "discuss A with @B #ops" } });
      fireEvent.keyDown(input, { key: "Enter" });

      await waitFor(() => expect(groupHeadings(/^Topics$/)).toEqual(["#ops (1)"]));
      expect(
        within(within(column(/^Topics$/)).getByRole("region", { name: "#ops (1)" })).getByText(
          "discuss A with @B #ops",
        ),
      ).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "#release (1)" })).not.toBeInTheDocument();
      expect(server.callsTo("notes.update")).toEqual([
        expect.objectContaining({ id: "x", text: "discuss A with @B #ops" }),
      ]);
    });

    it("keeps a stale undated note in its People and Topics groups, not only Time → Older", async () => {
      renderPage([
        makeNote({
          id: "s",
          text: "stale ask @B #release",
          updatedAt: local(2026, 10, 1),
          people: [B],
          topics: [release],
        }),
      ]);

      await within(await findColumn(/^Time$/)).findByRole("button", { name: "Older (1)" });

      expect(
        within(within(column(/^People$/)).getByRole("region", { name: "@B (1)" })).getByText(
          "stale ask @B #release",
        ),
      ).toBeInTheDocument();
      expect(
        within(
          within(column(/^Topics$/)).getByRole("region", { name: "#release (1)" }),
        ).getByText("stale ask @B #release"),
      ).toBeInTheDocument();
    });

    it("shows a hint in People and Topics when no open note has markers", async () => {
      renderPage([undated]);

      await screen.findByText("idea: dark mode");

      expect(
        within(column(/^People$/)).getByText("No open notes with @people"),
      ).toBeInTheDocument();
      expect(
        within(column(/^Topics$/)).getByText("No open notes with #topics"),
      ).toBeInTheDocument();
      expect(within(column(/^People$/)).queryByRole("heading", { level: 3 })).toBeNull();
    });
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
      expect(screen.queryByRole("region", { name: /^Time$/ })).not.toBeInTheDocument();
      expect(screen.queryByRole("region", { name: /^People$/ })).not.toBeInTheDocument();
      expect(screen.queryByRole("region", { name: /^Topics$/ })).not.toBeInTheDocument();
    });

    it("does not show the empty state when only completed notes exist", async () => {
      renderPage([done]);

      await screen.findByRole("button", { name: "Done (1)" });

      expect(screen.queryByText(/no notes yet/i)).not.toBeInTheDocument();
    });
  });
});
