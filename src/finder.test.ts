process.env.DATA_DIR = ".test-data/finder"; // eigene DB, damit parallele Testdateien sich nicht sperren
import { test } from "node:test";
import assert from "node:assert/strict";
import { db } from "./db.ts";
import express from "express";
import { hunter, dropcontact, domainFromCompany, ProviderStopError, providerFromEnv } from "./finder/providers.ts";
import { finderRouter } from "./finder/routes.ts";
import { findEmail, findAndStore, setProvider, startBulk, bulkStatus, cancelBulk, contactsMissingEmail, parseMinScore } from "./finder/finder.ts";
import type { Contact } from "./types.ts";

const anna: Contact = { id: 0, first_name: "Anna", last_name: "Muster", company: "ACME GmbH", position: "CEO", linkedin_url: "https://www.linkedin.com/in/anna/", email: null };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

test("Domain aus Firmenfeld", () => {
  assert.equal(domainFromCompany("https://www.acme.de/"), "acme.de");
  assert.equal(domainFromCompany("ACME GmbH"), null);
  assert.equal(domainFromCompany("acme.de"), "acme.de");
  assert.equal(domainFromCompany("s.Oliver"), null, "Firmenname mit Punkt");
  assert.equal(domainFromCompany("www.s.oliver"), "s.oliver");
});

test("Mindestwert aus .env", () => {
  assert.equal(parseMinScore(undefined), 50);
  assert.equal(parseMinScore(""), 50);
  assert.equal(parseMinScore("abc"), 50);
  assert.equal(parseMinScore("70"), 70);
});

test("Hunter: Treffer, kein Treffer, Key falsch", async () => {
  let url = "";
  const ok = hunter("k", (async (u: string) => { url = u; return json({ data: { email: "anna@acme.de", score: 91, verification: { status: "valid" } } }); }) as typeof fetch);
  assert.deepEqual(await ok.find(anna), { email: "anna@acme.de", score: 91, status: "valid", provider: "hunter" });
  assert.match(url, /company=ACME\+GmbH/);
  const none = hunter("k", (async () => json({ data: { email: null, score: null } })) as typeof fetch);
  assert.equal((await none.find(anna)).status, "not_found");
  const bad = hunter("k", (async () => json({ errors: [] }, 401)) as typeof fetch);
  await assert.rejects(bad.find(anna), ProviderStopError);
});

test("Dropcontact: wartet auf Ergebnis und bevorzugt persönliche Adresse", async () => {
  let polls = 0;
  const p = dropcontact("k", (async (u: string, init?: RequestInit) => {
    if (init?.method === "POST") return json({ request_id: "r1", error: false });
    polls++;
    return polls < 2 ? json({ success: false })
      : json({ success: true, data: [{ email: [{ email: "info@acme.de", qualification: "catch_all@pro" }, { email: "anna@acme.de", qualification: "nominative@pro" }] }] });
  }) as typeof fetch, { pollMs: 1 });
  const r = await p.find(anna);
  assert.equal(r.email, "anna@acme.de");
  assert.equal(r.score, 95);
});

function dropWith(emails: { email: string; qualification: string }[]) {
  return dropcontact("k", (async (_u: string, init?: RequestInit) => init?.method === "POST"
    ? json({ request_id: "r1" }) : json({ success: true, data: [{ email: emails }] })) as typeof fetch, { pollMs: 1 });
}

test("Dropcontact: keine Sammel- oder Privatadressen", async () => {
  assert.equal((await dropWith([{ email: "info@acme.de", qualification: "catch_all@pro" }]).find(anna)).email, null);
  assert.equal((await dropWith([{ email: "anna@gmail.com", qualification: "nominative@perso" }]).find(anna)).email, null);
  const r = await dropWith([{ email: "a@acme.de", qualification: "nominative@pro_catchall" },
    { email: "anna@acme.de", qualification: "nominative@pro_nocatchall" }]).find(anna);
  assert.deepEqual([r.email, r.score], ["anna@acme.de", 95]);
});

test("Dropcontact: Abbrechen wirkt sofort", async () => {
  const p = dropcontact("k", (async (_u: string, init?: RequestInit) => init?.method === "POST"
    ? json({ request_id: "r1" }) : json({ success: false })) as typeof fetch, { pollMs: 60_000 });
  const ac = new AbortController();
  const t = Date.now();
  setTimeout(() => ac.abort(), 20);
  await assert.rejects(p.find(anna, ac.signal), ProviderStopError);
  assert.ok(Date.now() - t < 2000);
});

test("Anbieter aus .env", () => {
  assert.equal(providerFromEnv({}), null);
  assert.equal(providerFromEnv({ HUNTER_API_KEY: "x" })?.name, "hunter");
  assert.equal(providerFromEnv({ HUNTER_API_KEY: "x", DROPCONTACT_API_KEY: "y" })?.name, "dropcontact");
  assert.equal(providerFromEnv({ FINDER_PROVIDER: "hunter", HUNTER_API_KEY: "x", DROPCONTACT_API_KEY: "y" })?.name, "hunter");
  assert.equal(providerFromEnv({ FINDER_PROVIDER: "hunter", DROPCONTACT_API_KEY: "y" })?.name, "dropcontact", "Rückfall auf vorhandenen Key");
});

function addContact(first: string, email: string | null = null): Contact {
  const r = db.prepare("INSERT INTO contacts (first_name, last_name, company, linkedin_url, email) VALUES (?, 'Test', 'ACME', ?, ?)")
    .run(first, `https://www.linkedin.com/in/${first}-${Date.now()}-${Math.random()}/`, email);
  return db.prepare("SELECT * FROM contacts WHERE id = ?").get(Number(r.lastInsertRowid)) as unknown as Contact;
}

test("findEmail, Speichern und Massen-Suche", async () => {
  db.exec("DELETE FROM finder_results; DELETE FROM contacts;");
  setProvider({ name: "fake", find: async (c) => c.first_name === "Low"
    ? { email: "low@acme.de", score: 10, status: "unknown", provider: "fake" }
    : c.first_name === "Stop" ? Promise.reject(new ProviderStopError("Guthaben aufgebraucht"))
    : { email: `${c.first_name.toLowerCase()}@acme.de`, score: 90, status: "valid", provider: "fake" } });

  const a = addContact("Anna");
  assert.equal(await findEmail(a), "anna@acme.de");
  assert.equal(await findEmail(addContact("Low")), null, "zu niedriger Wert");

  const r = await findAndStore(a);
  assert.equal(r.saved, true);
  assert.equal((db.prepare("SELECT email FROM contacts WHERE id = ?").get(a.id) as { email: string }).email, "anna@acme.de");

  addContact("Ben"); addContact("Stop"); addContact("Carl"); addContact("Hat", "hat@x.de");
  const missing = contactsMissingEmail();
  assert.deepEqual(missing.map((c) => c.first_name), ["Low", "Ben", "Stop", "Carl"]);
  startBulk(missing, { delayMs: 0 });
  while (bulkStatus().running) await new Promise((res) => setTimeout(res, 5));
  const s = bulkStatus();
  assert.equal(s.error, "Guthaben aufgebraucht", "hält bei leerem Guthaben an");
  assert.equal(s.done, 2);
  assert.equal(s.saved, 1); // Ben; Low liegt unter dem Mindestwert
  assert.deepEqual(contactsMissingEmail().map((c) => c.first_name), ["Stop", "Carl"]);
  setProvider(null);
});

test("Fehlende Firma zählt nicht als erfolglose Suche", async () => {
  setProvider({ name: "fake", find: async () => ({ email: null, score: null, status: "missing_data", provider: "fake" }) });
  const d = addContact("Dora");
  await findAndStore(d);
  assert.ok(contactsMissingEmail().some((c) => c.id === d.id));
  setProvider(null);
});

test("Massen-Suche lässt sich mitten in einer Abfrage abbrechen", async () => {
  db.exec("DELETE FROM finder_results; DELETE FROM contacts;");
  setProvider({ name: "slow", find: (_c, signal) => new Promise((_res, rej) =>
    signal?.addEventListener("abort", () => rej(new ProviderStopError("Abgebrochen")))) });
  startBulk([addContact("Eva"), addContact("Finn")], { delayMs: 0 });
  await new Promise((r) => setTimeout(r, 10));
  cancelBulk();
  while (bulkStatus().running) await new Promise((r) => setTimeout(r, 5));
  assert.equal(bulkStatus().error, "Abgebrochen");
  assert.equal(bulkStatus().done, 0);
  setProvider(null);
});

test("Fremde Webseiten können keine Suche starten", async () => {
  const app = express();
  app.use(express.json());
  app.use(finderRouter);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    // so sähe ein "no-cors"-Aufruf einer fremden Seite aus
    const r1 = await fetch(`${base}/api/finder/bulk`, { method: "POST", headers: { "Content-Type": "text/plain", Origin: "https://boese.example" }, body: "{}" });
    assert.equal(r1.status, 403);
    const r2 = await fetch(`${base}/api/finder/bulk`, { method: "POST", headers: { "Content-Type": "text/plain" } });
    assert.equal(r2.status, 403);
    const r3 = await fetch(`${base}/api/finder/bulk`, { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://boese.example" }, body: "{}" });
    assert.equal(r3.status, 403);
    // lokale Oberfläche: erreicht die Prüfung, scheitert dann an fehlender Auswahl
    const r4 = await fetch(`${base}/api/finder/bulk`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: "{}" });
    assert.equal(r4.status, 400);
    assert.match((await r4.json()).error, /Keine Kontakte/);
    const r5 = await fetch(`${base}/api/finder/bulk`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ contactIds: "missing", max: -5 }) });
    assert.equal(r5.status, 400);
  } finally { server.close(); }
});
