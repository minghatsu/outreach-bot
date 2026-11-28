import "./ai/test-env.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildUserPrompt, buildSystemPrompt, parseVariants, DEFAULT_PROFILE } from "./ai/prompt.ts";
import { db } from "./db.ts";
import * as store from "./ai/store.ts";

const c = { id: 1, first_name: "Anna", last_name: "Muster", company: "ACME", position: "CEO", linkedin_url: null, email: null };

test("KI-Prompt enthält Kontakt, Limit und Profil", () => {
  const u = buildUserPrompt("invite", c, "Postet viel über Nachhaltigkeit", { ...DEFAULT_PROFILE, inviteMaxChars: 200 }, 3);
  assert.match(u, /Vorname: Anna/);
  assert.match(u, /höchstens 200 Zeichen/);
  assert.match(u, /Nachhaltigkeit/);
  const s = buildSystemPrompt({ ...DEFAULT_PROFILE, offer: "Website-Check", address: "sie" });
  assert.match(s, /Website-Check/);
  assert.match(s, /per Sie/);
});

test("Profil wird beim Speichern bereinigt", () => {
  const p = store.saveProfile({ examples: null, inviteMaxChars: 999, variants: "x" } as never);
  assert.equal(p.examples, "");
  assert.equal(p.inviteMaxChars, 300);
  assert.equal(p.variants, 3);
});

test("KI-Antwort wird geprüft und bereinigt", () => {
  const v = parseVariants('{"variants":[{"subject":"","text":"  Hallo Anna "},{"subject":"x","text":""}]}');
  assert.deepEqual(v, [{ subject: "", text: "Hallo Anna" }]);
  assert.throws(() => parseVariants('{"foo":1}'));
});

test("Pro Kontakt und Art ist genau ein Vorschlag ausgewählt", () => {
  const id = Number(db.prepare("INSERT INTO contacts (first_name, email) VALUES ('Test', ?)").run(`t${Date.now()}@x.de`).lastInsertRowid);
  const ids = store.addSuggestions(id, "invite", [{ subject: "", text: "A" }, { subject: "", text: "B" }]);
  store.chooseSuggestion(ids[0]);
  store.chooseSuggestion(ids[1]);
  assert.equal(store.getChosen(id, "invite")?.text, "B");
  assert.equal(store.listSuggestions(id).filter((s) => s.chosen).length, 1);
  assert.equal(store.getChosen(id, "email"), null);
  assert.ok(!store.contactsWithout("invite").includes(id));
  db.prepare("DELETE FROM contacts WHERE id = ?").run(id);
});
