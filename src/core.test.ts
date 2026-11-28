import { test } from "node:test";
import assert from "node:assert/strict";
import { render } from "./templates.ts";
import { parseCsv, mapContact } from "./csv.ts";
import { DEFAULT_LIMITS, dailyQuota, isWorkingTime } from "./limits.ts";

const c = { id: 1, first_name: "Anna", last_name: "Muster", company: "ACME", position: "CEO", linkedin_url: null, email: null };

test("Platzhalter und Varianten", () => {
  assert.equal(render("Hallo {{Vorname}} von {{ Firma }}", c), "Hallo Anna von ACME");
  assert.equal(render("{Hi|Hallo} {{Vorname}}", c, () => 0.9), "Hallo Anna");
});

test("CSV mit Semikolon und Anführungszeichen", () => {
  const rows = parseCsv('Vorname;Nachname;Firma;LinkedIn\nAnna;Muster;"ACME; GmbH";https://de.linkedin.com/in/Anna-M?x=1\n');
  const m = mapContact(rows[0]);
  assert.equal(m.company, "ACME; GmbH");
  assert.equal(m.linkedin_url, "https://www.linkedin.com/in/anna-m/");
});

test("Tagesquote liegt bei 80-100 % und halbiert sich in der Aufwärmphase", () => {
  const d = new Date(2026, 10, 30, 10);
  const q = dailyQuota(DEFAULT_LIMITS, "invite", d);
  assert.ok(q >= 8 && q <= 10, String(q));
  const w = dailyQuota({ ...DEFAULT_LIMITS, warmupUntil: "2026-12-31" }, "invite", d);
  assert.ok(w >= 4 && w <= 5, String(w));
});

test("Arbeitszeiten", () => {
  assert.equal(isWorkingTime(DEFAULT_LIMITS, new Date(2026, 10, 30, 10)), true); // Montag
  assert.equal(isWorkingTime(DEFAULT_LIMITS, new Date(2026, 10, 29, 10)), false); // Sonntag
  assert.equal(isWorkingTime(DEFAULT_LIMITS, new Date(2026, 10, 30, 19)), false);
});

import { wantsUnsubscribe } from "./email.ts";
test("Abmeldung nur bei eigenem Text, nicht durch zitierten Footer", () => {
  const quoted = "Gerne, lass uns telefonieren!\n\nAm 28.11.2026 schrieb Sascha:\n> Hallo\n> --\n> antworte einfach mit „Abmelden“.";
  assert.equal(wantsUnsubscribe("Re: Kurze Frage", quoted), false);
  assert.equal(wantsUnsubscribe("Re: Kurze Frage", "Bitte abmelden.\n\nAm 28.11. schrieb Sascha:\n> ..."), true);
  assert.equal(wantsUnsubscribe("Abmelden", ""), true);
});

import { normalizeLinkedInUrl } from "./csv.ts";
test("Nur echte LinkedIn-Profil-URLs werden übernommen", () => {
  assert.equal(normalizeLinkedInUrl("linkedin.com/in/x"), "https://www.linkedin.com/in/x/");
  assert.equal(normalizeLinkedInUrl("https://evil.example/linkedin.com/in/x"), "");
  assert.equal(normalizeLinkedInUrl("file:///C:/x"), "");
  assert.equal(normalizeLinkedInUrl("https://de.linkedin.com/in/Max-M/?a=1"), "https://www.linkedin.com/in/max-m/");
});
