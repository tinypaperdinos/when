import fs from "node:fs";
import path from "node:path";
import { createApp } from "./app";
import { enricher } from "./enrichment/configured-enrichment";

// WHEN_WEB_DIR overrides where the built frontend is read from; by default it's
// apps/web/dist, found relative to this file (src/ under tsx, dist/ once compiled).
const webDir = process.env.WHEN_WEB_DIR ?? path.resolve(__dirname, "../../web/dist");
const serveWeb = fs.existsSync(path.join(webDir, "index.html"));

const app = createApp({ webDir: serveWeb ? webDir : undefined });

const port = Number(process.env.PORT ?? 3001);
// Unset keeps Node's default (all interfaces); set HOST=127.0.0.1 to accept local
// connections only.
const host = process.env.HOST;

const onListening = () => {
  console.log(`server listening on http://${host ?? "localhost"}:${port}`);
  console.log(serveWeb ? `web app: ${webDir}` : "web app: not built, serving API only");
  console.log(`enrichment: ${enricher.name}`);
};

if (host) {
  app.listen(port, host, onListening);
} else {
  app.listen(port, onListening);
}
