import express from "express";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter } from "./routers/app-router";

// The API server, shared by the dev server (index.ts) and the packaged CLI (cli.ts). It
// serves only /trpc: in development the client is a separate Vite server that proxies
// /trpc here. Only the CLI adds the built client on top (serve-built-web.ts).
export function createApp(): express.Express {
  const app = express();
  app.use("/trpc", createExpressMiddleware({ router: appRouter }));
  return app;
}
