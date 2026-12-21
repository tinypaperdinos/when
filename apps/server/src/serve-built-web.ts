import express from "express";

// Used only by the packaged CLI (cli.ts), which runs server and client as one process:
// serves the built web app (apps/web/dist) from an app made by createApp(). Development
// never uses this; there the client runs on its own Vite dev server.
export function serveBuiltWeb(app: express.Express, webDir: string): void {
  app.use(express.static(webDir, { index: false }));
  // Client-side routes (e.g. /people/b) have no file of their own: hand them the SPA
  // shell and let the router resolve them. Mount after createApp()'s /trpc, which
  // answers every path under it, including unknown procedures.
  app.get("/{*path}", (_req, res) => {
    // Relative to `root`, not an absolute path: send refuses an absolute path that has
    // a dot-directory anywhere in it (e.g. an install under ~/.local).
    res.sendFile("index.html", { root: webDir });
  });
}
