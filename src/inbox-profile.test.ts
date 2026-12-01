import { test } from "node:test";
import assert from "node:assert/strict";
import { parseProfileText } from "./inbox/profile.ts";

const SAMPLE = `Dominik Schmid
Dominik Schmid
· 2.
Leiter Marketing | Scalable Commerce & Brand Platforms | Growth & Performance Strategy im E.ON Umfeld
Regensburg, Bayern, Deutschland
Kontaktinfo
500+ Kontakte
Nachricht
Mehr
Berufserfahrung
Leiter Marketing, Channel- und Performance Management
Leiter Marketing, Channel- und Performance Management
energielösung GmbH · Vollzeit
Jan. 2021 bis heute`;

test("Profiltext wird ausgewertet", () => {
  const p = parseProfileText(SAMPLE, "Dominik Schmid");
  assert.match(p.headline, /^Leiter Marketing \| Scalable Commerce/);
  assert.equal(p.region, "Regensburg, Bayern, Deutschland");
  assert.equal(p.position, "Leiter Marketing, Channel- und Performance Management");
  assert.equal(p.company, "energielösung GmbH");
});

test("Firma aus der Headline, wenn keine Berufserfahrung da ist", () => {
  const p = parseProfileText("Anna Test\nGeschäftsführerin bei Muster GmbH\nBerlin\nKontaktinfo", "Anna Test");
  assert.equal(p.company, "Muster GmbH");
  assert.equal(p.position, "Geschäftsführerin");
  assert.equal(p.region, "Berlin");
});

test("Unbekannter Text liefert leere Felder statt Fehler", () => {
  const p = parseProfileText("", "");
  assert.deepEqual({ ...p }, { headline: "", region: "", company: "", position: "" });
});

test("Headline mit Wörtern wie Premium/Connected/1&1 wird nicht verworfen", () => {
  assert.equal(parseProfileText("Max M\nConnected Mobility Lead | Premium Accounts\nKontaktinfo", "Max M").headline, "Connected Mobility Lead | Premium Accounts");
  assert.equal(parseProfileText("Max M\n1&1 Ionos Manager\nKontaktinfo", "Max M").headline, "1&1 Ionos Manager");
  assert.equal(parseProfileText("Max M\nMehrwert-Berater bei X\nKontaktinfo", "Max M").headline, "Mehrwert-Berater bei X");
});

test("Rückstand wird gezählt", async () => {
  const { backlogCount } = await import("./inbox/profile.ts");
  assert.equal(typeof backlogCount(), "number");
});

test("Interne LinkedIn-Kennungen behalten ihre Schreibweise", async () => {
  const { normalizeLinkedInUrl } = await import("./csv.ts");
  assert.equal(normalizeLinkedInUrl("https://www.linkedin.com/in/ACoAABc1DeFgHiJkLmNoP/"), "https://www.linkedin.com/in/ACoAABc1DeFgHiJkLmNoP/");
  assert.equal(normalizeLinkedInUrl("https://www.linkedin.com/in/Max-Mustermann"), "https://www.linkedin.com/in/max-mustermann/");
});

test("Kleingeschriebene Kennung wird beim Zuordnen korrigiert, kein Doppelkontakt", async () => {
  const { db } = await import("./db.ts");
  const store = await import("./inbox/store.ts");
  const low = "https://www.linkedin.com/in/acoaaxyz123abcdef/";
  const real = "https://www.linkedin.com/in/ACoAAxyz123abcdef/";
  const id = Number(db.prepare("INSERT INTO contacts (first_name, last_name, linkedin_url) VALUES ('Lena','Klein',?)").run(low).lastInsertRowid);
  assert.equal(store.contactByLinkedIn(real, "Lena Klein"), id);
  assert.equal((db.prepare("SELECT linkedin_url FROM contacts WHERE id = ?").get(id) as { linkedin_url: string }).linkedin_url, real);
});

test("parseProfileText: echtes LinkedIn-Layout (Erfahrung, Kontaktinformationen, Region mit ·)", () => {
  const t = ["Anna Muster", "· 1.", "Marketing & Immobilien", "Rosenheim, Bayern, Deutschland", "·", "Kontaktinformationen", "WEDEON GmbH + 1 weitere",
    "Info", "Erfahrung", "Geschäftsführer", "Am Bergwald Immobilien GmbH & Co. KG · Selbstständig", "Apr. 2020–Heute · 6 Jahre", "Aktuell"].join("\n");
  const p = parseProfileText(t, "Anna Muster");
  assert.equal(p.headline, "Marketing & Immobilien");
  assert.equal(p.region, "Rosenheim, Bayern, Deutschland");
  assert.equal(p.position, "Geschäftsführer");
  assert.equal(p.company, "Am Bergwald Immobilien GmbH & Co. KG");
});

test("parseProfileText: gruppiertes Layout (Firma, Vollzeit, Rolle)", () => {
  const t = ["Timo H", "· 1.", "Inspiring people | Agentur", "München", "·", "Kontaktinformationen", "Erfahrung", "RedForest GmbH", "Vollzeit · 5 Jahre", "Geschäftsführer", "Jan. 2020–Heute · 5 Jahre"].join("\n");
  const p = parseProfileText(t, "Timo H");
  assert.equal(p.company, "RedForest GmbH");
  assert.equal(p.position, "Geschäftsführer");
});

test("parseProfileText: Ort/Remote wird nicht als Rolle genommen", () => {
  const t = ["A B", "· 1.", "Head", "München", "·", "Kontaktinformationen", "Erfahrung", "RedForest GmbH", "Vollzeit · 5 Jahre", "Remote", "Geschäftsführer", "Jan. 2020–Heute"].join("\n");
  const p = parseProfileText(t, "A B");
  assert.equal(p.company, "RedForest GmbH");
  assert.equal(p.position, "Geschäftsführer");
});
