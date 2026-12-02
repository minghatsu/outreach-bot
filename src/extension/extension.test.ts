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

test("Quelle wird als Tag und Herkunft gespeichert, Sales-Navigator-Kennung findet vorhandene Person am Namen", async () => {
  await withApi(async (call) => {
    db.prepare("INSERT INTO contacts (first_name, last_name, company, linkedin_url) VALUES ('Anna', 'Berg', 'Berg GmbH', 'https://www.linkedin.com/in/anna-berg-1a2/')").run();
    const k = Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES ('Quellen', '[]')").run().lastInsertRowid);
    const profiles = [
      { url: "https://www.linkedin.com/in/ACwAAAbCdEfGhIj/", name: "Anna Berg", card: "Anna Berg\nLeiterin bei Berg GmbH\nBonn" },
      { url: "https://www.linkedin.com/in/ACwAAAzzzzzzzzz/", name: "Ben Neu", card: "Ben Neu\nGründer bei Neu AG\nUlm" },
    ];
    const r = await call("/api/ext/import", { body: { profiles, source: "sales", tags: "Messe", campaignId: k } });
    assert.equal(r.status, 200);
    assert.deepEqual([r.json.created, r.json.updated, r.json.duplicates, r.json.enrolled], [1, 1, 1, 2]);
    // Gleicher Name ohne erkennbare Firma wird nicht zusammengelegt
    const noCo = await call("/api/ext/import", { body: { profiles: [{ url: "https://www.linkedin.com/in/ACwAAAqqqqqqqqq/", name: "Anna Berg", card: "Anna Berg" }], source: "reactions" } });
    assert.deepEqual([noCo.json.created, noCo.json.duplicates], [1, 0]);
    db.prepare("DELETE FROM contacts WHERE linkedin_url = 'https://www.linkedin.com/in/ACwAAAqqqqqqqqq/'").run();
    const anna = db.prepare("SELECT * FROM contacts WHERE first_name = 'Anna' AND last_name = 'Berg'").all() as any[];
    assert.equal(anna.length, 1, "keine zweite Anna angelegt");
    assert.equal(anna[0].linkedin_url, "https://www.linkedin.com/in/anna-berg-1a2/");
    assert.equal(anna[0].source, "sales");
    assert.match(anna[0].tags, /Messe/); assert.match(anna[0].tags, /Quelle: Sales Navigator/);
    // Kleingeschriebene alte Kennung wird wiedererkannt
    db.prepare("INSERT INTO contacts (first_name, last_name, linkedin_url) VALUES ('Lia', 'Alt', 'https://www.linkedin.com/in/acwaalteklein123/')").run();
    const lia = await call("/api/ext/import", { body: { profiles: [{ url: "https://www.linkedin.com/in/ACwAAlteKlein123/", name: "Lia Alt", card: "Lia Alt" }] } });
    assert.deepEqual([lia.json.created, lia.json.updated], [0, 1]);
    const ben = db.prepare("SELECT * FROM contacts WHERE first_name = 'Ben'").get() as any;
    assert.equal(ben.linkedin_url, "https://www.linkedin.com/in/ACwAAAzzzzzzzzz/"); // Groß-/Kleinschreibung der Kennung bleibt
    // zweiter Lauf: niemand wird doppelt angelegt
    const r2 = await call("/api/ext/import", { body: { profiles, source: "sales" } });
    assert.deepEqual([r2.json.created, r2.json.updated], [0, 2]);
    // Tag lässt sich abschalten, unbekannte Quelle wird ignoriert
    await call("/api/ext/import", { body: { profiles: [{ url: "https://www.linkedin.com/in/cara-x/", name: "Cara X", card: "Cara X" }], source: "gruppe?!", sourceTag: false } });
    const cara = db.prepare("SELECT * FROM contacts WHERE first_name = 'Cara'").get() as any;
    assert.equal(cara.tags, ""); assert.equal(cara.source, "");
    const st = (await call("/api/ext/ping")).status; assert.equal(st, 200);
  });
});

test("Zwei verschiedene Personen mit gleichem Namen werden ohne interne Kennung nicht zusammengeworfen", async () => {
  await withApi(async (call) => {
    db.prepare("INSERT INTO contacts (first_name, last_name, linkedin_url) VALUES ('Tom', 'Klein', 'https://www.linkedin.com/in/tom-klein-a/')").run();
    const r = await call("/api/ext/import", { body: { profiles: [{ url: "https://www.linkedin.com/in/tom-klein-b/", name: "Tom Klein", card: "Tom Klein" }], source: "group" } });
    assert.deepEqual([r.json.created, r.json.duplicates], [1, 0]);
  });
});

test("Tageslimit fürs Nachladen schützt das Konto", async () => {
  await withApi(async (call) => {
    db.exec("DELETE FROM import_runs");
    const p = (i: number) => ({ url: `https://www.linkedin.com/in/limit-${i}/`, name: `Limit Person${i}`, card: "x" });
    for (let i = 0; i < 2; i++) assert.equal((await call("/api/ext/import", { body: { profiles: [p(i)], source: "search", pages: 15 } })).status, 200);
    const over = await call("/api/ext/import", { body: { profiles: [p(9)], source: "search", pages: 1 } });
    assert.equal(over.status, 400);
    assert.match(over.json.error, /Seiten zum automatischen Blättern/);
    assert.equal(db.prepare("SELECT 1 FROM contacts WHERE first_name = 'Limit' AND last_name = 'Person9'").get(), undefined);
    db.exec("DELETE FROM import_runs");
  });
});
