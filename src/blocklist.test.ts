// Sperrlisten: gelten für LinkedIn und E-Mail, in Kampagnen, beim Import und beim Serienversand. Alles Attrappen, nichts geht nach außen.
process.env.DATA_DIR = ".test-data/blocklist-" + process.pid;
process.env.MAIL_USER = "sascha@example.de";
process.env.MAIL_PASSWORD = "x";
process.env.MAIL_FROM_NAME = "Sascha";
process.env.SENDER_COMPANY = "Muster GmbH";
process.env.SENDER_ADDRESS = "Musterstraße 1, 12345 Musterstadt";

import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

const { db, setSetting } = await import("./db.ts");
const li = await import("./linkedin.ts");
const mail = await import("./email.ts");
const engine = await import("./engine.ts");
const bl = await import("./blocklist/store.ts");
const { readEntries } = await import("./blocklist/routes.ts");
assert.match(process.env.DATA_DIR!, /\.test-data/);
after(() => rmSync(process.env.DATA_DIR!, { recursive: true, force: true }));

const calls: string[] = [];
const sentMails: string[] = [];
li.__setLinkedInDriver({
  async visitProfile(u) { calls.push("visit " + u); return { kind: "done" }; },
  async sendInvite(u) { calls.push("invite " + u); return { kind: "done" }; },
  async isConnected() { return { kind: "done", connected: true }; },
  async sendMessage(u) { calls.push("message " + u); return { kind: "done" }; },
  async hasReplied() { return false; },
});
mail.__setTransportFactory(() => ({
  async sendMail(m: any) { sentMails.push(m.to); return {}; },
  async verify() { return true; },
  close() {},
} as any));

beforeEach(() => {
  for (const t of ["actions", "enrollments", "campaigns", "contacts", "unsubscribes", "blocklist"]) db.exec(`DELETE FROM ${t}`);
  calls.length = 0; sentMails.length = 0;
  engine.resume();
  setSetting("limits", { workingHours: { start: 0, end: 24, days: [0, 1, 2, 3, 4, 5, 6] } });
});

function contact(first: string, url: string | null, email: string | null, company = "ACME", position = "CEO") {
  return Number(db.prepare("INSERT INTO contacts (first_name,last_name,company,position,linkedin_url,email) VALUES (?,?,?,?,?,?)")
    .run(first, "Muster", company, position, url, email).lastInsertRowid);
}

test("Einträge werden vereinheitlicht, Ungültiges abgelehnt", () => {
  assert.equal(bl.addRule("person", " Anna@Firma.DE "), "added");
  assert.equal(bl.addRule("person", "anna@firma.de"), "exists");
  assert.equal(bl.addRule("person", "kaputt@"), "invalid");
  assert.equal(bl.addRule("person", "Anna"), "invalid", "ein einzelnes Wort ist als Name zu ungenau");
  assert.equal(bl.addRule("domain", "https://www.Beispiel.de/seite"), "added");
  assert.equal(bl.addRule("domain", "beispiel.de"), "exists");
  assert.equal(bl.addRule("domain", "kein domain"), "invalid");
  assert.equal(bl.addRule("company", "Beispiel GmbH"), "added");
  assert.equal(bl.addRule("company", "GmbH"), "invalid");
  assert.equal(bl.addRule("keyword", "ab"), "invalid");
  assert.equal(bl.addRule("person", "https://de.linkedin.com/in/Anna-Beispiel?x=1"), "added");
});

test("Treffer: Person, Firma, Domain, Stichwort, Abmeldung, Nicht kontaktieren", () => {
  bl.addRule("person", "anna@firma.de");
  bl.addRule("person", "linkedin.com/in/ben-beispiel");
  bl.addRule("person", "Cora Muster");
  bl.addRule("company", "Beispiel GmbH");
  bl.addRule("domain", "gesperrt.de");
  bl.addRule("keyword", "Personalvermittlung");
  db.prepare("INSERT INTO unsubscribes (email) VALUES (?)").run("uwe@frei.de");
  const m = bl.matcher();
  assert.match(m({ email: "ANNA@firma.de" })!, /Person/);
  assert.match(m({ linkedin_url: "https://www.linkedin.com/in/ben-beispiel/" })!, /Person/);
  assert.match(m({ first_name: "cora", last_name: "MUSTER" })!, /Person/);
  assert.match(m({ company: "beispiel gmbh." })!, /Firma/);
  assert.match(m({ company: "Beispiel AG" })!, /Firma/, "Rechtsform spielt keine Rolle");
  assert.match(m({ email: "x@gesperrt.de" })!, /Domain/);
  assert.match(m({ email: "x@mail.gesperrt.de" })!, /Domain/, "Unterdomains zählen mit");
  assert.equal(m({ email: "x@nichtgesperrt.de" }), null);
  assert.equal(m({ email: "x@mygesperrt.de" }), null, "ähnlicher Name ist keine Unterdomain");
  assert.match(m({ company: "Meier", position: "Leiter Personalvermittlung" })!, /Stichwort/);
  assert.match(m({ email: "uwe@frei.de" })!, /abgemeldet/);
  assert.match(m({ do_not_contact: 1 })!, /Nicht kontaktieren/);
  assert.equal(m({ first_name: "Zora", last_name: "Neu", company: "Andere", email: "z@ok.de" }), null);
});

test("Listen lesen: Typ/Wert, Spalten je Art, einfache Liste", () => {
  assert.deepEqual(readEntries("typ;wert\nfirma;Beispiel GmbH\ndomain;a.de\nstichwort;Recruiter"), [
    { kind: "company", raw: "Beispiel GmbH" }, { kind: "domain", raw: "a.de" }, { kind: "keyword", raw: "Recruiter" }]);
  assert.deepEqual(readEntries("email,firma,domain\na@b.de,Muster AG,\n,,x.de"), [
    { kind: "person", raw: "a@b.de" }, { kind: "company", raw: "Muster AG" }, { kind: "domain", raw: "x.de" }]);
  assert.deepEqual(readEntries("a@b.de\nfirma.de\nBeispiel GmbH\n"), [
    { kind: "person", raw: "a@b.de" }, { kind: "domain", raw: "firma.de" }, { kind: "company", raw: "Beispiel GmbH" }]);
});

test("Kampagne: Gesperrte bekommen auf LinkedIn und per E-Mail nie etwas, andere schon", async () => {
  const bad = contact("Anna", "https://www.linkedin.com/in/anna/", "anna@gesperrt.de");
  const ok = contact("Ben", "https://www.linkedin.com/in/ben/", "ben@gut.de");
  bl.addRule("domain", "gesperrt.de");
  const steps = [{ type: "message", text: "Hallo {{Vorname}}" }, { type: "email", subject: "Frage", text: "Hallo {{Vorname}}" }];
  const k = Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES (?,?)").run("T", JSON.stringify(steps)).lastInsertRowid);
  for (const id of [bad, ok]) db.prepare("INSERT INTO enrollments (campaign_id, contact_id, next_run_at) VALUES (?,?,datetime('now','-1 minutes'))").run(k, id);
  for (let i = 0; i < 8; i++) await engine.tick();
  assert.deepEqual(sentMails, ["ben@gut.de"]);
  assert.ok(calls.every((c) => c.includes("/ben/")), calls.join(" | "));
  const e = db.prepare("SELECT * FROM enrollments WHERE contact_id=?").get(bad) as any;
  assert.equal(e.state, "skipped");
  assert.match(e.last_error, /Gesperrt/);
});

test("Eintrag nach dem Einplanen stoppt laufende Schritte sofort, nur für Treffer", () => {
  const a = contact("Anna", "https://www.linkedin.com/in/anna/", null, "Beispiel GmbH");
  const b = contact("Ben", "https://www.linkedin.com/in/ben/", null, "Andere AG");
  const k = Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES (?,?)").run("T", "[]").lastInsertRowid);
  for (const id of [a, b]) db.prepare("INSERT INTO enrollments (campaign_id, contact_id) VALUES (?,?)").run(k, id);
  bl.addRule("company", "Beispiel GmbH");
  const r = bl.stopBlocked();
  assert.deepEqual(r, { blocked: 1, stopped: 1 });
  assert.equal((db.prepare("SELECT state FROM enrollments WHERE contact_id=?").get(a) as any).state, "skipped");
  assert.equal((db.prepare("SELECT state FROM enrollments WHERE contact_id=?").get(b) as any).state, "active");
});

test("Direkter Versand und Serienmail prüfen die Sperrliste, auch erst beim Senden", async () => {
  bl.addRule("domain", "gesperrt.de");
  const r = await mail.sendEmail("x@gesperrt.de", "Hallo", "Text");
  assert.equal(r.kind, "skip");
  assert.equal(sentMails.length, 0);
  // Adresse gehört zu einem Kontakt, dessen Firma gesperrt ist
  contact("Cora", null, "cora@gut.de", "Beispiel GmbH");
  bl.addRule("company", "Beispiel GmbH");
  assert.match(bl.blockReasonForEmail("cora@gut.de")!, /Firma/);
  assert.equal(bl.blockReasonForEmail("fremd@gut.de"), null);
});

test("Zeitversetzte Serienmail: Eintrag nach dem Einplanen verhindert den Versand", async () => {
  const outbox = await import("./mailclient/outbox.ts");
  const m = { to: ["spaet@gesperrt.de"], cc: [], bcc: [], subject: "Hallo", text: "Text" } as any;
  const id = outbox.enqueue("sascha@example.de", m, Buffer.from("Subject: Hallo\r\n\r\nText"), Date.now() - 1000, "batch1");
  const single = outbox.enqueue("sascha@example.de", m, Buffer.from("Subject: Hallo\r\n\r\nText"), Date.now() + 3_600_000, null);
  bl.addRule("domain", "gesperrt.de");
  assert.equal(await outbox.processDue(), 0);
  const r = db.prepare("SELECT status, error FROM mail_outbox WHERE id=?").get(id) as any;
  assert.equal(r.status, "canceled");
  assert.match(r.error, /Gesperrt/);
  const r2 = db.prepare("SELECT status, error FROM mail_outbox WHERE id=?").get(single) as any;
  assert.equal(r2.status, "queued", "noch nicht fällig");
  // Auch eine einzeln geschriebene, zeitversetzte Mail wird beim Senden geprüft
  db.prepare("UPDATE mail_outbox SET send_at = ? WHERE id = ?").run(Date.now() - 1000, single);
  assert.equal(await outbox.processDue(), 0);
  const r3 = db.prepare("SELECT status, error FROM mail_outbox WHERE id=?").get(single) as any;
  assert.equal(r3.status, "canceled");
  assert.match(r3.error, /Gesperrt/);
});

test("Antworten aus der Inbox und LinkedIn-Unterhaltungen prüfen die Sperrliste", async () => {
  const id = contact("Lena", "https://www.linkedin.com/in/lena/", "lena@frei.de", "Beispiel GmbH");
  assert.equal(bl.blockReasonForConversation(id, "Lena Muster"), null);
  bl.addRule("company", "Beispiel GmbH");
  assert.match(bl.blockReasonForConversation(id, "Lena Muster")!, /Firma/);
  // ohne verknüpften Kontakt gilt der Name der Gegenseite
  bl.addRule("person", "Max Mustermann");
  assert.match(bl.blockReasonForConversation(null, "Max  Mustermann")!, /Person/);
  assert.equal(bl.blockReasonForConversation(null, "Einzelname"), null);
  const sync = await import("./inbox/email-sync.ts");
  await assert.rejects(sync.replyByEmail({ id: 1, channel: "email", account: "sascha@example.de", counterpart_address: "lena@frei.de" } as any, "Hallo"), /Sperrliste/);
});

test("Sperre aufheben: beendete Teilnahmen laufen wieder an", () => {
  const a = contact("Anna", "https://www.linkedin.com/in/anna/", null, "Beispiel GmbH");
  const k = Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES (?,?)").run("T", "[]").lastInsertRowid);
  db.prepare("INSERT INTO enrollments (campaign_id, contact_id) VALUES (?,?)").run(k, a);
  bl.addRule("company", "Beispiel GmbH");
  bl.addRule("keyword", "ceo");
  bl.stopBlocked();
  assert.equal((db.prepare("SELECT state FROM enrollments").get() as any).state, "skipped");
  db.prepare("DELETE FROM blocklist WHERE kind='company'").run();
  assert.equal(bl.releaseUnblocked(), 0, "Stichwort sperrt noch");
  db.prepare("DELETE FROM blocklist").run();
  assert.equal(bl.releaseUnblocked(), 1);
  assert.equal((db.prepare("SELECT state FROM enrollments").get() as any).state, "active");
});

test("Liste ohne Kopfzeile: Namen gehören zur gewählten Art, Adressen und Domains erkennt man selbst", () => {
  assert.deepEqual(readEntries("Anna Beispiel\na@b.de\nfirma.de", "person"), [
    { kind: "person", raw: "Anna Beispiel" }, { kind: "person", raw: "a@b.de" }, { kind: "domain", raw: "firma.de" }]);
});

test("Doppelte Adresse in zwei Kontakten: ist einer gesperrt, ist die Adresse gesperrt", () => {
  contact("A", "https://www.linkedin.com/in/a/", "dup@x.de", "ACME");
  db.prepare("UPDATE contacts SET do_not_contact = 1 WHERE first_name = 'A'").run();
  contact("B", "https://www.linkedin.com/in/b/", "dup@x.de", "ACME");
  assert.match(bl.blockReasonForEmail("dup@x.de")!, /Nicht kontaktieren/);
});

test("Team: Mitarbeiter und Leser kommen nicht an die Sperrliste", async () => {
  const { allowed } = await import("./team.ts");
  for (const role of ["member", "viewer"] as const) {
    for (const [method, p] of [["GET", "/api/blocklist"], ["POST", "/api/blocklist"], ["POST", "/api/blocklist/import"], ["DELETE", "/api/blocklist/1"]]) {
      assert.equal(allowed(role, method!, p!), false, `${role} ${method} ${p}`);
    }
  }
  assert.equal(allowed("owner", "GET", "/api/blocklist"), true);
});

test("Stichwörter gelten nur als ganzes Wort, Firmennamen mit Umlauten bleiben unterscheidbar", () => {
  bl.addRule("keyword", "CTO");
  const m = bl.matcher();
  assert.match(m({ position: "CTO & Gründer" })!, /Stichwort/);
  assert.equal(m({ position: "Director of Sales" }), null);
  assert.equal(m({ position: "Doktor" }), null);
  assert.notEqual(bl.normCompany("Käse GmbH"), bl.normCompany("Kä AG"));
});
