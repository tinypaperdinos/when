import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createTRPCClient, httpBatchLink } from "@trpc/client";
import { RouterProvider } from "@tanstack/react-router";
import type { AppRouter } from "server";
import { TRPCProvider } from "../trpc";
import { router } from "../router";

// Renders through the app's real `router` export (the same instance `main.tsx` passes
// to `RouterProvider`), not a bare `render(<RootRoute />)`, since the active-link hook
// needs a real router context.

function jsonResponse(body: unknown) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  );
}

// NotesPage fires a batched tRPC list query on mount; this stub answers any batched
// request with an empty array per requested procedure. The nav doesn't depend on what
// the routed page renders, so the page content itself isn't asserted.
function emptyListFetch() {
  return vi.fn((input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    const match = decodeURIComponent(url).match(/\/trpc\/([^?]+)/);
    const paths = match ? match[1].split(",") : [];
    return jsonResponse(paths.map(() => ({ result: { data: [] } })));
  }) as unknown as typeof fetch;
}

function renderApp() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const trpcClient = createTRPCClient<AppRouter>({
    links: [httpBatchLink({ url: "/trpc", fetch: emptyListFetch() })],
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>
        <RouterProvider router={router} />
      </TRPCProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("RootRoute nav", () => {
  it("marks Notes active on the root route", async () => {
    await router.navigate({ to: "/" });
    renderApp();

    const notesLink = await screen.findByRole("link", { name: "Notes" });

    await waitFor(() => expect(notesLink).toHaveClass("border-accent"));
  });

  it("marks Notes inactive on another route", async () => {
    await router.navigate({ to: "/dev/ui" });
    renderApp();

    const notesLink = await screen.findByRole("link", { name: "Notes" });

    // Wait on the positive inactive class first so the negative assertion below can't
    // pass vacuously before the link has rendered against the /dev/ui location.
    await waitFor(() => expect(notesLink).toHaveClass("text-ink/60"));
    expect(router.state.location.pathname).toBe("/dev/ui");
    expect(notesLink).not.toHaveClass("border-accent");
  });

  it("has no Calendar link", async () => {
    await router.navigate({ to: "/" });
    renderApp();

    await screen.findByRole("link", { name: "Notes" });

    expect(screen.queryByRole("link", { name: "Calendar" })).toBeNull();
  });
});
