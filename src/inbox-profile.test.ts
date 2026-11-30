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
