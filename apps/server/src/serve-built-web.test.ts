import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app";
import { serveBuiltWeb } from "./serve-built-web";

async function listen(webDir?: string): Promise<{ server: Server; baseUrl: string }> {
  const app = createApp();
  if (webDir) serveBuiltWeb(app, webDir);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

describe("serveBuiltWeb", () => {
  let webDir: string;
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    // A dot-directory in the path, as in an install under ~/.local: absolute paths
    // through one are refused by `send` unless the app passes them relative to a root.
    webDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "when-web-")), ".install", "dist");
    fs.mkdirSync(webDir, { recursive: true });
    fs.writeFileSync(path.join(webDir, "index.html"), "<!doctype html><title>shell</title>");
    fs.mkdirSync(path.join(webDir, "assets"));
    fs.writeFileSync(path.join(webDir, "assets", "app.js"), "console.log('app');");
    ({ server, baseUrl } = await listen(webDir));
  });

  afterAll(() => {
    server.close();
    fs.rmSync(path.resolve(webDir, "../.."), { recursive: true, force: true });
  });

  it("serves index.html at the root", async () => {
    const res = await fetch(`${baseUrl}/`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<title>shell</title>");
  });

  it("serves built assets as files", async () => {
    const res = await fetch(`${baseUrl}/assets/app.js`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("console.log('app');");
  });

  it("falls back to index.html for client-side routes", async () => {
    const res = await fetch(`${baseUrl}/people/b`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<title>shell</title>");
  });

  it("leaves /trpc to the API instead of the SPA fallback", async () => {
    const res = await fetch(`${baseUrl}/trpc/notes.doesNotExist`);
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/json");
  });
});

describe("createApp on its own (the dev server)", () => {
  it("serves the API only, not the client", async () => {
    const { server, baseUrl } = await listen();
    try {
      const res = await fetch(`${baseUrl}/`);
      expect(res.status).toBe(404);
    } finally {
      server.close();
    }
  });
});
