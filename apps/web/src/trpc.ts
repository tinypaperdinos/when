import { createTRPCClient, httpBatchLink } from "@trpc/client";
import { createTRPCContext } from "@trpc/tanstack-react-query";
import type { AppRouter } from "server";

export const { TRPCProvider, useTRPC } = createTRPCContext<AppRouter>();

export const trpcClient = createTRPCClient<AppRouter>({
  links: [
    httpBatchLink({
      url: "/trpc",
    }),
  ],
});

// Derived from `AppRouter`'s real inferred output rather than a hand-written
// interface (see AGENT_RULES.md: "never hand-write a manual type for API
// responses"). The inferred type says `Date`, but with no `superjson` transformer
// configured `dueDate`, `completedAt`, `createdAt` and `updatedAt` arrive as ISO
// strings — wrap them in `new Date(...)` before calling any `Date` method.
export type Note = Awaited<ReturnType<typeof trpcClient.notes.list.query>>[number];
