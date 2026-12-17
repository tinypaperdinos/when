import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createTRPCClient, httpBatchLink } from "@trpc/client";
import type { AppRouter } from "server";
import { TRPCProvider } from "../trpc";
import { NoteCaptureForm } from "./note-capture-form";

interface PendingCreate {
  text: string;
  timeZone: string | undefined;
  resolve: () => void;
  reject: (message: string) => void;
}

// Every notes.create request stays pending until the test settles it, so the tests can
// observe the form while a save is in flight and settle saves in any order.
function controlledCreateFetch() {
  const creates: PendingCreate[] = [];
  const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    expect(decodeURIComponent(url)).toContain("/trpc/notes.create");
    const body = JSON.parse(String(init?.body)) as Record<
      string,
      { text: string; timeZone?: string }
    >;
    return new Promise<Response>((resolve, reject) => {
      creates.push({
        text: body["0"].text,
        timeZone: body["0"].timeZone,
        resolve: () =>
          resolve(
            new Response(JSON.stringify([{ result: { data: { id: "n1" } } }]), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
          ),
        reject: (message) => reject(new Error(message)),
      });
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, creates };
}

function renderForm(fetchImpl: typeof fetch) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const trpcClient = createTRPCClient<AppRouter>({
    links: [httpBatchLink({ url: "/trpc", fetch: fetchImpl })],
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>
        <NoteCaptureForm />
      </TRPCProvider>
    </QueryClientProvider>,
  );
}

function input() {
  return screen.getByLabelText("New note") as HTMLInputElement;
}

function capture(text: string) {
  fireEvent.change(input(), { target: { value: text } });
  fireEvent.submit(input().form!);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("NoteCaptureForm", () => {
  it("focuses the input on mount (E1)", () => {
    renderForm(controlledCreateFetch().fetchImpl);

    expect(document.activeElement).toBe(input());
  });

  it("sends the exact text and clears the input before the server answers (E2)", async () => {
    const { fetchImpl, creates } = controlledCreateFetch();
    renderForm(fetchImpl);

    capture("  call Bob tomorrow  ");

    expect(input().value).toBe("");
    expect(document.activeElement).toBe(input());
    await waitFor(() => expect(creates).toHaveLength(1));
    expect(creates[0].text).toBe("  call Bob tomorrow  ");
  });

  it("sends the browser's timezone with the note", async () => {
    const { fetchImpl, creates } = controlledCreateFetch();
    renderForm(fetchImpl);

    capture("call Bob tomorrow");

    await waitFor(() => expect(creates).toHaveLength(1));
    expect(creates[0].timeZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it("puts focus back in the input after a capture even if it had moved", () => {
    renderForm(controlledCreateFetch().fetchImpl);
    fireEvent.change(input(), { target: { value: "buy milk" } });
    input().blur();

    fireEvent.submit(input().form!);

    expect(document.activeElement).toBe(input());
  });

  it("does nothing for blank or whitespace-only input (E4)", async () => {
    const { fetchImpl } = controlledCreateFetch();
    renderForm(fetchImpl);

    capture("");
    capture("   ");

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(input().value).toBe("   ");
  });

  it("keeps the input enabled while a save is pending and sends a second capture (E5)", async () => {
    const { fetchImpl, creates } = controlledCreateFetch();
    renderForm(fetchImpl);

    capture("first");
    await waitFor(() => expect(creates).toHaveLength(1));

    expect(input()).toBeEnabled();
    expect(input()).not.toHaveAttribute("readonly");
    capture("second");

    await waitFor(() => expect(creates).toHaveLength(2));
    expect(creates.map((c) => c.text)).toEqual(["first", "second"]);
  });

  describe("create failure (E3)", () => {
    it("shows an error and restores the text when the input is still empty", async () => {
      const { fetchImpl, creates } = controlledCreateFetch();
      renderForm(fetchImpl);

      capture("buy milk");
      await waitFor(() => expect(creates).toHaveLength(1));
      creates[0].reject("server down");

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Couldn't save note: server down",
      );
      expect(input().value).toBe("buy milk");
    });

    it("keeps newly typed text and names the failed text in the error", async () => {
      const { fetchImpl, creates } = controlledCreateFetch();
      renderForm(fetchImpl);

      capture("buy milk");
      await waitFor(() => expect(creates).toHaveLength(1));
      fireEvent.change(input(), { target: { value: "something new" } });
      creates[0].reject("server down");

      expect(await screen.findByRole("alert")).toHaveTextContent(
        'Couldn\'t save note "buy milk": server down',
      );
      expect(input().value).toBe("something new");
    });

    it("reports an earlier failure even when a later capture was sent after it", async () => {
      const { fetchImpl, creates } = controlledCreateFetch();
      renderForm(fetchImpl);

      capture("first");
      await waitFor(() => expect(creates).toHaveLength(1));
      capture("second");
      await waitFor(() => expect(creates).toHaveLength(2));
      creates[0].reject("server down");

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Couldn't save note: server down",
      );
      expect(input().value).toBe("first");
    });
  });

  describe("error lifetime (E6)", () => {
    async function failOnce() {
      const harness = controlledCreateFetch();
      renderForm(harness.fetchImpl);
      capture("buy milk");
      await waitFor(() => expect(harness.creates).toHaveLength(1));
      harness.creates[0].reject("server down");
      await screen.findByRole("alert");
      return harness;
    }

    it("is not cleared by typing", async () => {
      await failOnce();

      fireEvent.change(input(), { target: { value: "buy oat milk" } });

      expect(screen.getByRole("alert")).toBeInTheDocument();
    });

    it("is not cleared by a blank Enter", async () => {
      await failOnce();

      capture("   ");

      expect(screen.getByRole("alert")).toBeInTheDocument();
    });

    it("is cleared by the next non-blank submit while it is still pending", async () => {
      const { creates } = await failOnce();

      capture("retry");

      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      await waitFor(() => expect(creates).toHaveLength(2));
    });

    it("stays cleared once the next submit succeeds", async () => {
      const { creates } = await failOnce();

      capture("retry");
      await waitFor(() => expect(creates).toHaveLength(2));
      creates[1].resolve();

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(input().value).toBe("");
    });

    it("is replaced by the next submit's own failure", async () => {
      const { creates } = await failOnce();

      capture("retry");
      await waitFor(() => expect(creates).toHaveLength(2));
      creates[1].reject("still down");

      await waitFor(() =>
        expect(screen.getByRole("alert")).toHaveTextContent(
          "Couldn't save note: still down",
        ),
      );
      expect(input().value).toBe("retry");
    });
  });
});
