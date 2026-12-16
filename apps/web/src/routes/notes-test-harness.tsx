import type { ReactNode } from "react";
import { vi } from "vitest";
import { render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createTRPCClient, httpBatchLink } from "@trpc/client";
import type { AppRouter } from "server";
import { TRPCProvider, type Note } from "../trpc";

// Test-only helpers shared by the note row and page tests: an in-memory stand-in for
// the `notes` router behind a stubbed fetch, so mutations and the list refetch that
// follows them run through the real tRPC client and TanStack Query.

export interface WireNote {
  id: string;
  text: string;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  dueDate: string | null;
  dueDateHasTime: boolean;
  dueDateSource: "rule" | null;
  people: { id: string; name: string; source: "rule" }[];
  topics: { id: string; name: string; source: "rule" }[];
}

export function makeNote(fields: Partial<WireNote> & Pick<WireNote, "id" | "text">): WireNote {
  const now = new Date().toISOString();
  return {
    completedAt: null,
    createdAt: now,
    updatedAt: now,
    dueDate: null,
    dueDateHasTime: false,
    dueDateSource: null,
    people: [],
    topics: [],
    ...fields,
  };
}

// The inferred `Note` type says `Date` for date fields, but at runtime they're strings.
export function asNote(note: WireNote): Note {
  return note as unknown as Note;
}

interface FakeNotesServerOptions {
  extract?: (text: string) => Partial<WireNote>;
}

export function fakeNotesServer(initial: WireNote[], options: FakeNotesServerOptions = {}) {
  const notes = initial.map((note) => ({ ...note }));
  const calls: { path: string; input: unknown }[] = [];
  const failures: Record<string, string[]> = {};

  function find(id: string) {
    const note = notes.find((candidate) => candidate.id === id);
    if (!note) throw new Error(`unknown note ${id}`);
    return note;
  }

  function handle(path: string, input: Record<string, unknown>) {
    switch (path) {
      case "notes.list":
        return notes;
      case "notes.create": {
        const note = makeNote({
          id: `created-${notes.length + 1}`,
          text: String(input.text),
          ...options.extract?.(String(input.text)),
        });
        notes.unshift(note);
        return note;
      }
      case "notes.update": {
        const note = find(String(input.id));
        Object.assign(
          note,
          { text: input.text, updatedAt: new Date().toISOString() },
          options.extract?.(String(input.text)),
        );
        return note;
      }
      case "notes.setCompleted": {
        const note = find(String(input.id));
        note.completedAt = input.completed ? new Date().toISOString() : null;
        note.updatedAt = new Date().toISOString();
        return note;
      }
      default:
        throw new Error(`unhandled procedure ${path}`);
    }
  }

  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input.toString(), "http://localhost");
    const paths = decodeURIComponent(url.pathname).split("/trpc/")[1].split(",");
    const inputs = JSON.parse(
      init?.body ? String(init.body) : (url.searchParams.get("input") ?? "{}"),
    ) as Record<string, Record<string, unknown>>;

    const results = paths.map((path, index) => {
      const procedureInput = inputs[String(index)] ?? {};
      calls.push({ path, input: procedureInput });
      const failure = failures[path]?.shift();
      if (failure) throw new Error(failure);
      return { result: { data: handle(path, procedureInput) } };
    });

    return new Response(JSON.stringify(results), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;

  return {
    fetchImpl,
    callsTo: (path: string) => calls.filter((call) => call.path === path).map((call) => call.input),
    failNext: (path: string, message: string) => {
      (failures[path] ??= []).push(message);
    },
  };
}

export function renderWithTrpc(ui: ReactNode, fetchImpl: typeof fetch) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const trpcClient = createTRPCClient<AppRouter>({
    links: [httpBatchLink({ url: "/trpc", fetch: fetchImpl })],
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>
        {ui}
      </TRPCProvider>
    </QueryClientProvider>,
  );
}
