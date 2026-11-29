import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { writeFileSync } from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { designsRouter, DESIGNS_DIR, listDesigns } from "./designs/routes.ts";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a5a20000000049454e44ae426082", "hex");

test("Eigene Designs: hochladen, zuordnen, ausliefern, entfernen", async () => {
  const app = express();
  app.use(express.json());
  app.use((_req, res, next) => { res.locals.remote = false; next(); });
  app.use(designsRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    let d = await (await fetch(`${base}/api/designs`)).json();
    assert.equal(d.slots.contacts.url, null);
    assert.equal(d.credit, "", "ohne eigene Bilder keine Quellenangabe");

    const up = await fetch(`${base}/api/designs/contacts`, { method: "POST", headers: { "Content-Type": "image/png" }, body: PNG });
    assert.equal(up.status, 200);
    d = await (await fetch(`${base}/api/designs`)).json();
    assert.match(d.slots.contacts.url, /^\/eigene-designs\/kontakte\.png\?v=\d+$/);
    assert.equal(d.credit, "Illustrationen von Freepik");

    const img = await fetch(base + d.slots.contacts.url);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get("content-type"), "image/png");
    assert.match(img.headers.get("content-security-policy") ?? "", /sandbox/);

    // Datei mit Umlaut direkt in den Ordner gelegt
    writeFileSync(path.join(DESIGNS_DIR(), "Aktivität.PNG"), PNG);
    assert.ok(listDesigns().activity);

    // Unbekannte Plätze, falsche Typen und Pfade werden abgelehnt
    assert.equal((await fetch(`${base}/api/designs/__proto__`, { method: "POST", headers: { "Content-Type": "image/png" }, body: PNG })).status, 400);
    assert.equal((await fetch(`${base}/api/designs/contacts`, { method: "POST", headers: { "Content-Type": "text/html" }, body: "<b>x</b>" })).status, 400);
    assert.equal((await fetch(`${base}/eigene-designs/..%2Foutreach.db`)).status, 404);
    assert.equal((await fetch(`${base}/eigene-designs/notiz.txt`)).status, 404);

    assert.equal((await fetch(`${base}/api/designs/contacts`, { method: "DELETE" })).status, 200);
    d = await (await fetch(`${base}/api/designs`)).json();
    assert.equal(d.slots.contacts.url, null);
  } finally { server.close(); }
});
