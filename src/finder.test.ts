process.env.DATA_DIR = ".test-data/finder"; // eigene DB, damit parallele Testdateien sich nicht sperren
import { test } from "node:test";
import assert from "node:assert/strict";
import { db } from "./db.ts";
import { hunter, dropcontact, domainFromCompany, ProviderStopError, providerFromEnv } from "./finder/providers.ts";
import { findEmail, findAndStore, setProvider, startBulk, bulkStatus, contactsMissingEmail } from "./finder/finder.ts";
import type { Contact } from "./types.ts";

const anna: Contact = { id: 0, first_name: "Anna", last_name: "Muster", company: "ACME GmbH", position: "CEO", linkedin_url: "https://www.linkedin.com/in/anna/", email: null };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

test("Domain aus Firmenfeld", () => {
  assert.equal(domainFromCompany("https://www.acme.de/"), "acme.de");
  assert.equal(domainFromCompany("ACME GmbH"), null);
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

test("Anbieter aus .env", () => {
  assert.equal(providerFromEnv({}), null);
  assert.equal(providerFromEnv({ HUNTER_API_KEY: "x" })?.name, "hunter");
  assert.equal(providerFromEnv({ HUNTER_API_KEY: "x", DROPCONTACT_API_KEY: "y" })?.name, "dropcontact");
  assert.equal(providerFromEnv({ FINDER_PROVIDER: "hunter", HUNTER_API_KEY: "x", DROPCONTACT_API_KEY: "y" })?.name, "hunter");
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
