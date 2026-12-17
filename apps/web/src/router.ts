import { createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { RootRoute } from "./routes/root-route";
import { NotesPage } from "./routes/notes-page";
import { UiDemoPage } from "./routes/ui-demo-page";

const rootRoute = createRootRoute({
  component: RootRoute,
});

const notesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: NotesPage,
});

// Dev-only demo route: only added to the route tree when running the dev server
// (`import.meta.env.DEV`), so it's dead-code-eliminated from production builds and never
// reachable in production.
const devRoutes = import.meta.env.DEV
  ? [
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/ui",
        component: UiDemoPage,
      }),
    ]
  : [];

const routeTree = rootRoute.addChildren([notesRoute, ...devRoutes]);

export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
