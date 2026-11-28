import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import http from "node:http";
import { localOnly } from "./security.ts";

test("localOnly blockt fremde Seiten und einfache Formular-Anfragen", async () => {
  const app = express();
  app.use(localOnly);
  app.post("/x", (_req, res) => res.json({ ok: true }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as { port: number }).port;
  const base = `http://localhost:${port}`;
  const post = (headers: Record<string, string>) => fetch(`${base}/x`, { method: "POST", headers, body: "{}" });
  try {
    assert.equal((await post({ "Content-Type": "application/json" })).status, 200);
    assert.equal((await post({ "Content-Type": "application/json", Origin: base })).status, 200);
    assert.equal((await post({ "Content-Type": "application/json", Origin: "https://boese.example" })).status, 403);
    assert.equal((await post({ "Content-Type": "text/plain" })).status, 403);
    assert.equal((await post({ "Content-Type": "application/x-www-form-urlencoded" })).status, 403);
    const status = await new Promise<number>((resolve) => {
      const r = http.request({ host: "127.0.0.1", port, path: "/x", method: "POST",
        headers: { Host: "evil.example", "Content-Type": "application/json" } }, (res) => resolve(res.statusCode ?? 0));
      r.end("{}");
    });
    assert.equal(status, 403);
  } finally {
    server.close();
  }
});
