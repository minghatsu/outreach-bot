import { test, after } from "node:test";
import assert from "node:assert/strict";
import { db } from "./db.ts";
import { keyStatus, saveKeys, applyStoredKeys } from "./keys.ts";
import { DEFAULT_PROFILE } from "./ai/prompt.ts";
import { AiFatalError, AiRateLimitError, askJson, generateReply, generateVariants, isConfigured } from "./ai/claude.ts";
import { detect } from "./calendar/detect.ts";
import * as detectMod from "./calendar/detect.ts";
import * as inbox from "./inbox/store.ts";
import * as cal from "./calendar/store.ts";
import { emitNewInbound } from "./events.ts";
import { setAccountSetting } from "./db.ts";

// Die KI wird nie wirklich gefragt: jeder Netzwerkaufruf wird durch eine Testantwort ersetzt.
const echteFetch = globalThis.fetch;
let anfragen: { body: string }[] = [];
let antwort: () => Response = () => new Response("{}", { status: 500 });
globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
  anfragen.push({ body: String(init?.body ?? "") });
  return antwort();
}) as typeof fetch;
after(() => { globalThis.fetch = echteFetch; });

const nachricht = (text: string, stop = "end_turn") =>
  new Response(JSON.stringify({
    id: "msg_test", type: "message", role: "assistant", model: "test", stop_reason: stop, stop_sequence: null,
    content: [{ type: "text", text }], usage: { input_tokens: 1, output_tokens: 1 },
  }), { status: 200, headers: { "content-type": "application/json" } });
const fehler = (status: number) =>
  new Response(JSON.stringify({ type: "error", error: { type: "x", message: "x" } }), { status, headers: { "content-type": "application/json", "x-should-retry": "false" } });

const kontakt = { id: 1, first_name: "Anna", last_name: "Muster", company: "ACME", position: "CEO", linkedin_url: null, email: null };
const profil = { ...DEFAULT_PROFILE, variants: 2 };

test("Schlüssel: speichern, Status ohne Wert, entfernen, ungültige Eingaben", () => {
  assert.equal(saveKeys({ HUNTER_API_KEY: "  abc123  " }).HUNTER_API_KEY.set, true);
  assert.equal(process.env.HUNTER_API_KEY, "abc123");
  assert.equal(keyStatus().HUNTER_API_KEY.source, "settings");
  assert.ok(!JSON.stringify(keyStatus()).includes("abc123"), "der Schlüssel selbst wird nie gezeigt");
  assert.throws(() => saveKeys({ HUNTER_API_KEY: "mit Leerzeichen" }), /Leerzeichen/);
  assert.throws(() => saveKeys({ HUNTER_API_KEY: "x".repeat(301) }), /zu lang/);
  assert.equal(keyStatus().HUNTER_API_KEY.set, true, "ein abgelehnter Wert ändert nichts");
  // nicht genannte Schlüssel bleiben, leerer Text entfernt
  saveKeys({ DROPCONTACT_API_KEY: "d1" });
  saveKeys({ HUNTER_API_KEY: "" });
  assert.equal(keyStatus().HUNTER_API_KEY.set, false);
  assert.equal(keyStatus().DROPCONTACT_API_KEY.set, true);
  saveKeys({ DROPCONTACT_API_KEY: "" });
  applyStoredKeys();
  assert.equal(process.env.DROPCONTACT_API_KEY, undefined);
});

test("KI: ohne Zugang kommt eine verständliche Meldung, nichts wird gesendet", async () => {
  const alt = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  anfragen = [];
  assert.equal(isConfigured(), false);
  await assert.rejects(generateVariants("invite", kontakt, "x1", profil), (e) => e instanceof AiFatalError && /Zugang/.test((e as Error).message));
  await assert.rejects(askJson("s", "u", {}), AiFatalError);
  assert.equal(anfragen.length, 0);
  if (alt) process.env.ANTHROPIC_API_KEY = alt;
});

test("KI: Textvorschläge werden gelesen, begrenzt und kurz zwischengespeichert", async () => {
  process.env.ANTHROPIC_API_KEY = "sk-ant-test-nicht-echt";
  anfragen = [];
  antwort = () => nachricht(JSON.stringify({ variants: [{ subject: "", text: " Hallo Anna " }, { subject: "", text: "Zweite" }, { subject: "", text: "Dritte" }] }));
  const v = await generateVariants("invite", kontakt, "cache-test", profil, 2);
  assert.deepEqual(v.map((x) => x.text), ["Hallo Anna", "Zweite"]);
  v[0].text = "verändert";
  const v2 = await generateVariants("invite", kontakt, "cache-test", profil, 2);
  assert.equal(anfragen.length, 1, "gleiche Anfrage wird nicht noch einmal bezahlt");
  assert.equal(v2[0].text, "Hallo Anna", "der Zwischenspeicher gibt Kopien heraus");
});

test("KI: Ablehnung, abgeschnittene Antwort und Serverfehler werden einfach erklärt", async () => {
  process.env.ANTHROPIC_API_KEY = "sk-ant-test-nicht-echt";
  antwort = () => nachricht("{}", "refusal");
  await assert.rejects(generateVariants("invite", kontakt, "refusal", profil), /abgelehnt/);
  antwort = () => nachricht("{}", "max_tokens");
  await assert.rejects(generateVariants("invite", kontakt, "zulang", profil), /zu lang/);
  antwort = () => fehler(401);
  await assert.rejects(generateVariants("invite", kontakt, "401", profil), (e) => e instanceof AiFatalError && /Schlüssel/.test((e as Error).message));
  antwort = () => fehler(403);
  await assert.rejects(generateVariants("invite", kontakt, "403", profil), (e) => e instanceof AiFatalError && /nicht zu/.test((e as Error).message));
  antwort = () => fehler(404);
  await assert.rejects(generateVariants("invite", kontakt, "404", profil), (e) => e instanceof AiFatalError && /Modell/.test((e as Error).message));
  antwort = () => fehler(429);
  await assert.rejects(generateVariants("invite", kontakt, "429", profil), AiRateLimitError);
  antwort = () => fehler(500);
  await assert.rejects(generateVariants("invite", kontakt, "500", profil), /gerade ein Problem/);
  // Fehlertexte zeigen nie Technik
  antwort = () => fehler(401);
  await assert.rejects(generateReply("Anna", [{ who: "them", text: "Hi" }], profil), (e) => !/401|Error|api/i.test((e as Error).message));
});

test("KI: Antwortentwurf ohne Anführungszeichen, gekürzt, leere Antwort ist ein Fehler", async () => {
  process.env.ANTHROPIC_API_KEY = "sk-ant-test-nicht-echt";
  antwort = () => nachricht("„Gern, Donnerstag passt.“");
  assert.equal(await generateReply("Anna", [{ who: "them", text: "Donnerstag?" }], profil), "Gern, Donnerstag passt.");
  antwort = () => nachricht(("wort ").repeat(400));
  const lang = await generateReply("Anna", [{ who: "them", text: "lang" }], profil);
  assert.ok(lang.length <= 905 && lang.endsWith("…"), `Länge ${lang.length}`);
  antwort = () => nachricht("   ");
  await assert.rejects(generateReply("Anna", [{ who: "them", text: "leer" }], profil), /keinen Text/);
});

test("KI: strukturierte Anfrage liest JSON, lehnt Ablehnung und Müll ab", async () => {
  process.env.ANTHROPIC_API_KEY = "sk-ant-test-nicht-echt";
  antwort = () => nachricht('{"a":1}');
  assert.deepEqual(await askJson("s", "u", { type: "object" }), { a: 1 });
  antwort = () => nachricht("{}", "refusal");
  await assert.rejects(askJson("s", "u", {}), /keine brauchbare Antwort/);
  antwort = () => nachricht("kein json");
  await assert.rejects(askJson("s", "u", {}));
  antwort = () => fehler(429);
  await assert.rejects(askJson("s", "u", {}), AiRateLimitError);
});

test("Termin-Erkennung: Gespräch aus der Nachricht, Anfrage ohne Zeit, Fehler ohne Absturz", async () => {
  process.env.ANTHROPIC_API_KEY = "sk-ant-test-nicht-echt";
  antwort = () => nachricht(JSON.stringify({ kind: "agreed", start: "2099-03-04T10:00", durationMin: 45, title: "Gespräch", place: "Zoom" }));
  const f = await detect([{ who: "me", text: "Donnerstag 10 Uhr?" }, { who: "them", text: "Passt, gerne" }], "Anna", new Date("2099-03-01T08:00:00Z"));
  assert.equal(f?.kind, "agreed");
  assert.match(anfragen.at(-1)!.body, /Anna: Passt, gerne/);
  antwort = () => nachricht("{}");
  assert.equal(await detect([{ who: "them", text: "Hallo" }], ""), null);
});

test("Termin-Erkennung: neue Nachricht legt Termin oder Anfrage an, ohne Doppelte", async () => {
  process.env.ANTHROPIC_API_KEY = "sk-ant-test-nicht-echt";
  setAccountSetting("calendarAuto", true);
  const ergebnisse: cal.Appointment[] = [];
  detectMod.startDetection((a) => ergebnisse.push(a));
  detectMod.startDetection(() => assert.fail("zweiter Start darf nichts abonnieren"));

  const neueUnterhaltung = (key: string, text: string, betreff = "") => {
    const c = inbox.createConversation({ channel: "email", threadKey: key, contactId: null, account: "a@example.org", name: "Anna Muster", address: "anna@example.org", subject: betreff });
    inbox.addMessage(c.id, { externalId: key + "-1", direction: "in", senderName: "Anna", subject: betreff, body: text, at: new Date() });
    return c;
  };
  const warten = async (n: number) => { for (let i = 0; i < 50 && ergebnisse.length < n; i++) await new Promise((r) => setTimeout(r, 20)); };
  const melden = (id: number) => emitNewInbound({ channel: "email", conversationId: id, name: "Anna Muster", preview: "", account: "a@example.org" });

  // feste Zusage in der Zukunft
  const c1 = neueUnterhaltung("t-zusage", "Gerne, Donnerstag um 10 Uhr passt");
  antwort = () => nachricht(JSON.stringify({ kind: "agreed", start: "2099-03-04T10:00", durationMin: 45, title: "Gespräch mit Anna", place: "Zoom" }));
  melden(c1.id);
  await warten(1);
  assert.equal(ergebnisse[0]?.status, "confirmed");
  assert.equal(ergebnisse[0]?.starts_at, "2099-03-04 09:00:00");
  assert.equal(ergebnisse[0]?.duration_min, 45);

  // dieselbe Zusage noch einmal: kein zweiter Termin
  melden(c1.id);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(ergebnisse.length, 1);

  // Wunsch ohne Zeit: offene Anfrage, nur eine je Unterhaltung; Formular-Mail erkennt die Quelle
  const c2 = neueUnterhaltung("t-anfrage", "Bitte um Rückruf zu meiner Anfrage", "Anfrage über das Kontaktformular");
  antwort = () => nachricht(JSON.stringify({ kind: "request", start: "", durationMin: 0, title: "", place: "" }));
  melden(c2.id);
  await warten(2);
  assert.equal(ergebnisse[1]?.status, "request");
  assert.equal(ergebnisse[1]?.starts_at, null);
  assert.equal(ergebnisse[1]?.source, "website");
  assert.equal(ergebnisse[1]?.duration_min, 30);
  melden(c2.id);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(ergebnisse.length, 2);

  // spätere feste Zusage macht aus der Anfrage einen festen Termin
  inbox.addMessage(c2.id, { externalId: "t-anfrage-2", direction: "in", senderName: "Anna", body: "Freitag 9:30 Uhr passt", at: new Date(Date.now() + 1000) });
  antwort = () => nachricht(JSON.stringify({ kind: "agreed", start: "2099-03-05T09:30", durationMin: 30, title: "Rückruf", place: "Telefon" }));
  melden(c2.id);
  await warten(3);
  assert.equal(ergebnisse[2]?.id, ergebnisse[1]?.id);
  assert.equal(ergebnisse[2]?.status, "confirmed");

  // Smalltalk, "none", Schalter aus und unbekannte Unterhaltung: nichts passiert, kein Aufruf der KI
  anfragen = [];
  const c3 = neueUnterhaltung("t-smalltalk", "Danke dir!");
  melden(c3.id);
  melden(999999);
  setAccountSetting("calendarAuto", false);
  melden(c1.id);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(anfragen.length, 0);
  assert.equal(ergebnisse.length, 3);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM appointments WHERE conversation_id = ?").get(c3.id) as { n: number }).n, 0);

  // KI-Fehler beim Erkennen stürzt nichts ab
  setAccountSetting("calendarAuto", true);
  const c4 = neueUnterhaltung("t-fehler", "Können wir morgen telefonieren?");
  antwort = () => fehler(500);
  const alt = console.error;
  const meldungen: string[] = [];
  console.error = (...a: unknown[]) => { meldungen.push(a.join(" ")); };
  try {
    melden(c4.id);
    await new Promise((r) => setTimeout(r, 200));
  } finally { console.error = alt; }
  assert.ok(meldungen.some((m) => /Termin-Erkennung/.test(m)));
  assert.equal(ergebnisse.length, 3);
});
