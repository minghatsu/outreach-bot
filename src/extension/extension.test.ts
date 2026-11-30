import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import { db } from "../db.ts";
import { localOnly } from "../security.ts";
import { EXTENSION_ORIGIN, extensionRouter, extensionToken } from "./routes.ts";
import { parseCardText, splitName } from "./parse.ts";

test("Namen werden sauber geteilt", () => {
  assert.deepEqual(splitName("Max Mustermann"), { first: "Max", last: "Mustermann" });
  assert.deepEqual(splitName("Dr. Anna Maria Schmidt, MBA"), { first: "Anna Maria", last: "Schmidt" });
  assert.deepEqual(splitName("Miriam Weis • 2."), { first: "Miriam", last: "Weis" });
  assert.deepEqual(splitName("Madonna"), { first: "Madonna", last: "" });
});

test("Eintrag aus der Suche: Headline und Ort", () => {
  const p = parseCardText("Max Mustermann\n• 2.\nGeschäftsführer bei Muster GmbH\nHamburg, Deutschland\nAktuell: Geschäftsführer bei Muster GmbH\nVernetzen", "Max Mustermann");
  assert.equal(p.headline, "Geschäftsführer bei Muster GmbH");
  assert.equal(p.region, "Hamburg, Deutschland");
  assert.equal(p.company, "Muster GmbH");
});

async function withApi(fn: (call: (path: string, o?: { method?: string; origin?: string | null; token?: string | null; body?: unknown; type?: string }) => Promise<{ status: number; json: any }>) => Promise<void>) {
  const app = express();
  app.use(extensionRouter);
  app.use(localOnly);
  app.use(express.json());
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as AddressInfo).port;
  const call = async (path: string, o: { method?: string; origin?: string | null; token?: string | null; body?: unknown; type?: string } = {}) => {
    const headers: Record<string, string> = {};
    if (o.origin !== null) headers.Origin = o.origin ?? EXTENSION_ORIGIN;
    if (o.token !== null) headers.Authorization = `Bearer ${o.token ?? extensionToken()}`;
    if (o.body !== undefined) headers["Content-Type"] = o.type ?? "application/json";
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: o.method ?? (o.body !== undefined ? "POST" : "GET"), headers, body: o.body !== undefined ? JSON.stringify(o.body) : undefined });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  try { await fn(call); } finally { server.close(); }
}

test("Schnittstelle: ohne Token, mit fremdem Origin oder ohne Origin abgelehnt", async () => {
  await withApi(async (call) => {
    assert.equal((await call("/api/ext/ping")).status, 200);
    assert.equal((await call("/api/ext/ping", { token: null })).status, 401);
    assert.equal((await call("/api/ext/ping", { token: "falsch" })).status, 401);
    assert.equal((await call("/api/ext/ping", { origin: "https://evil.example" })).status, 403);
    assert.equal((await call("/api/ext/ping", { origin: null })).status, 200); // GET der Erweiterung ohne Origin, mit Token
    assert.equal((await call("/api/ext/ping", { origin: null, token: null })).status, 401);
    assert.equal((await call("/api/ext/import", { origin: null, body: { profiles: [] } })).status, 403);
    assert.equal((await call("/api/ext/import", { body: { profiles: [] }, type: "text/plain" })).status, 415);
  });
});

test("Import legt Kontakt an, ergänzt nur leere Felder und weist Kampagne zu", async () => {
  await withApi(async (call) => {
    const k = Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES ('Test', '[]')").run().lastInsertRowid);
    const p = { url: "https://www.linkedin.com/in/Max-Muster/?miniProfileUrn=x", name: "Max Muster", card: "Max Muster\nLeiter Vertrieb bei Muster GmbH\nKöln", avatarUrl: "https://media.licdn.com/a.jpg" };
    const r = await call("/api/ext/import", { body: { profiles: [p, { url: "https://example.com", name: "X Y" }], campaignId: k, tags: "Messe, VIP" } });
    assert.equal(r.status, 200);
    assert.deepEqual([r.json.created, r.json.updated, r.json.enrolled, r.json.skipped], [1, 0, 1, 1]);
    const c = db.prepare("SELECT * FROM contacts WHERE linkedin_url = ?").get("https://www.linkedin.com/in/max-muster/") as any;
    assert.equal(c.first_name, "Max"); assert.equal(c.company, "Muster GmbH"); assert.equal(c.region, "Köln"); assert.equal(c.tags, "Messe, VIP");
    db.prepare("UPDATE contacts SET company = 'Eigene Firma' WHERE id = ?").run(c.id);
    const r2 = await call("/api/ext/import", { body: { profiles: [p], tags: "Neu" } });
    assert.deepEqual([r2.json.created, r2.json.updated], [0, 1]);
    const c2 = db.prepare("SELECT * FROM contacts WHERE id = ?").get(c.id) as any;
    assert.equal(c2.company, "Eigene Firma"); assert.equal(c2.tags, "Messe, VIP, Neu");
    const l = await call("/api/ext/lookup", { body: { urls: ["https://www.linkedin.com/in/max-muster/"] } });
    const card = Object.values(l.json.found)[0] as any;
    assert.equal(card.campaigns[0].campaign, "Test");
    const lists = (await call("/api/ext/campaigns")).json.lists as { name: string; n: number }[];
    assert.equal(lists.find((x) => x.name === "Messe")?.n, 1);
  });
});
