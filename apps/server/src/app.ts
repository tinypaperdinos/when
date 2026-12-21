import express from "express";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter } from "./routers/app-router";

export interface AppOptions {
  // Directory of the built web app (apps/web/dist). When set, the server also serves the
  // frontend, so a production install is one process on one port. In development Vite
  // serves the frontend and proxies /trpc here, so this is left unset.
  webDir?: string;
}

export function createApp({ webDir }: AppOptions = {}): express.Express {
  const app = express();

  app.use("/trpc", createExpressMiddleware({ router: appRouter }));

  if (webDir) {
    app.use(express.static(webDir, { index: false }));
    // Client-side routes (e.g. /people/b) have no file of their own: hand them the SPA
    // shell and let the router resolve them. /trpc never reaches here — the tRPC
    // middleware answers every path under it, including unknown procedures.
    app.get("/{*path}", (_req, res) => {
      // Relative to `root`, not an absolute path: send refuses an absolute path that has
      // a dot-directory anywhere in it (e.g. an install under ~/.local).
      res.sendFile("index.html", { root: webDir });
    });
  }

  return app;
}
