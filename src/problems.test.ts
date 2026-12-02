import "./ai/test-env.ts";
import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import express from "express";
import { db, setSetting } from "./db.ts";
import "./inbox/store.ts"; // legt die Inbox-Tabellen an, die der Diagnose-Test befüllt
import { buildDiagnosis, captureProblems, clearProblems, explain, listProblems, problemsRouter, recordActionFailure, recordProblem, redact, resetNameCache } from "./problems.ts";

const RUN = Math.random().toString(36).slice(2, 8);
const TECH = /Error|Exception|ERR_|\bE[A-Z]{4,}\b|undefined|null|stack|\bat \S+:\d+/;

test("Fehler werden in einfache Sätze übersetzt, ohne Technik", () => {
  const cases: [string, RegExp][] = [
    ["getaddrinfo ENOTFOUND imap.ionos.de", /Internetverbindung/],
    ["Error: connect ETIMEDOUT 1.2.3.4:993", /nicht rechtzeitig/],
    ["Invalid credentials (Failure) AUTHENTICATIONFAILED", /Anmeldung beim Postfach/],
    ["401 invalid x-api-key", /Zugangsschlüssel/],
    ["429 rate limit exceeded", /bremst/],
    ["ENOSPC: no space left on device, write", /Speicherplatz/],
    ["EBUSY: resource busy or locked, open 'C:\\x\\outreach.db'", /gesperrt/],
    ["Target page, context or browser has been closed", /Browserfenster/],
    ["page.goto: net::ERR_ABORTED authwall", /neue Anmeldung/],
    ["Timeout 30000ms exceeded. waiting for locator('div.msg-form')", /Stelle auf LinkedIn/],
    ["TypeError: Cannot read properties of undefined (reading 'x')", /unerwarteter Fehler/],
  ];
  for (const [raw, re] of cases) {
    const e = explain(raw);
    assert.match(e.text, re, raw);
    assert.doesNotMatch(e.text + e.hint, TECH, raw);
    assert.ok(e.hint.length > 10, "jeder Hinweis sagt, was zu tun ist");
  }
});

test("Bereich kommt aus dem Kürzel des Protokolls", () => {
  assert.equal(explain("[Inbox/E-Mail] 2 Fehler", "Inbox/E-Mail").area, "E-Mail-Abruf");
  assert.equal(explain("[Sicherung] ENOSPC").area, "Datensicherung");
  assert.equal(explain("[Planer] PAUSIERT (Konto 1): LinkedIn zeigt eine Sicherheitsabfrage").area, "Versand");
});

test("Unbekannte oder technische Texte werden nie wörtlich gezeigt", () => {
  assert.equal(explain("Zq@@ weird {\"a\":1} at /usr/lib/x.js:12:3").text, "Etwas hat nicht geklappt.");
  // eigene deutsche Sätze bleiben lesbar
  assert.equal(explain("Nachrichtenfeld wurde nicht angeboten").text, "Nachrichtenfeld wurde nicht angeboten.");
});

test("redact entfernt Adressen, Schlüssel, Zitate und Pfade", () => {
  const r = redact(`Fehler bei max.muster@gmx.de https://www.linkedin.com/in/max-muster-123?x=1 sk-ant-api03-abcdefghij password=Geheim123 "Hallo Max, wie geht es dir" C:\\Users\\Sascha\\x.db +49 170 1234567`);
  for (const bad of ["max.muster", "max-muster", "sk-ant", "Geheim123", "Hallo Max", "Sascha", "1234567", "x=1"]) assert.ok(!r.includes(bad), bad + " in " + r);
  assert.match(r, /www\.linkedin\.com/);
});

test("Diagnose enthält keine Passwörter, Schlüssel, Adressen oder Nachrichtentexte", () => {
  const PW = `Pa55wort-${RUN}-x`, KEY = `sk-ant-${RUN}-geheimerschluessel`, MSG = `VERTRAULICH-Nachricht-${RUN}`, MAIL = `kontakt-${RUN}@example.org`, NAME = `Erika${RUN}`;
  setSetting("mailAccounts", [{ user: MAIL, pass: PW, provider: "andere", fromName: "Sascha", dailyLimit: 40, smtpHost: "smtp.example.org", imapHost: "imap.example.org" }]);
  setSetting("apiKeys", { ANTHROPIC_API_KEY: KEY });
  process.env.ANTHROPIC_API_KEY = KEY;
  const cid = Number(db.prepare("INSERT INTO contacts (first_name, last_name, email) VALUES (?, 'Muster', ?)").run(NAME, `erika-${RUN}@example.org`).lastInsertRowid);
  const conv = Number(db.prepare("INSERT INTO inbox_conversations (channel, thread_key, contact_id, counterpart_name) VALUES ('linkedin', ?, ?, ?)").run(`li:diag-${RUN}`, cid, NAME).lastInsertRowid);
  db.prepare("INSERT INTO inbox_messages (conversation_id, external_id, direction, body, at) VALUES (?, ?, 'in', ?, datetime('now'))").run(conv, `diag-${RUN}`, MSG);
  db.prepare("INSERT INTO actions (type, ok, detail, contact_id) VALUES ('message', 0, ?, ?)").run(`Fehler bei ${MAIL}: ${MSG} Passwort ${PW}`, cid);
  // Auch wenn ein Fehlertext Geheimnisse enthält, dürfen sie nicht in die Datei
  recordProblem(`[IMAP] 1 Fehler:\n  ${MAIL}: Invalid credentials für ${PW} und Schlüssel ${KEY} bei „${MSG}“`);
  recordProblem(`Error: Timeout waiting for selector "text=${MSG}" login ${PW}`);

  const d = buildDiagnosis();
  for (const secret of [PW, KEY, MSG, MAIL, NAME, `erika-${RUN}`]) assert.ok(!d.includes(secret), `Diagnose enthält ${secret}`);
  assert.match(d, /Version:/);
  assert.match(d, /Kontakte: \d+/);
  assert.match(d, /E-Mail-Postfächer eingerichtet: 1/);
  assert.match(d, /ANTHROPIC_API_KEY eingetragen: ja/);
  assert.match(d, /Anmeldung beim Postfach/);
  clearProblems();
});

test("Hinweise von Node selbst werden nicht als Problem angezeigt", () => {
  clearProblems();
  recordProblem("(node:5851) ExperimentalWarning: SQLite is an experimental feature and might change at any time");
  assert.ok(!listProblems(50).some((p) => /Experimental/.test(p.tech + p.text)));
});

test("Problemliste: Klartext, Zeit, Zusammenfassen, nur eigenes Konto, Leeren wirkt", () => {
  db.prepare("INSERT OR IGNORE INTO accounts (id, name) VALUES (2, 'Team B')").run();
  clearProblems(1); clearProblems(2);
  recordProblem("[Inbox/E-Mail] getaddrinfo ENOTFOUND imap.example.org", "", 1);
  recordProblem("[Inbox/E-Mail] getaddrinfo ENOTFOUND imap.example.org", "", 1);
  recordProblem("[Sicherung] ENOSPC", "", 2);
  recordActionFailure("invite", "Timeout 30000ms exceeded. waiting for locator(x)");
  const list = listProblems(50, 1);
  assert.equal(list.filter((p) => p.area === "E-Mail-Abruf").length, 1, "gleiche Meldung wird zusammengefasst");
  assert.equal(list.find((p) => p.area === "E-Mail-Abruf")!.n, 2);
  assert.ok(list.some((p) => /^Einladung nicht ausgeführt\. Eine Stelle auf LinkedIn/.test(p.text)));
  assert.ok(!list.some((p) => p.area === "Datensicherung"), "Problem eines anderen Kontos bleibt unsichtbar");
  for (const p of list) { assert.match(p.at, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/); assert.doesNotMatch(p.text, TECH); }
  clearProblems(1);
  assert.equal(listProblems(50, 1).length, 0, "Liste leeren leert wirklich");
  assert.equal(listProblems(50, 2).length, 1, "und nur das eigene Konto");
  clearProblems(2);
});

test("Fehler mit „Konto N“ im Kürzel landen im richtigen Konto", () => {
  db.prepare("INSERT OR IGNORE INTO accounts (id, name) VALUES (2, 'Team B')").run();
  clearProblems(1); clearProblems(2);
  recordProblem("[Inbox/LinkedIn] Konto 2: getaddrinfo ENOTFOUND www.linkedin.com");
  assert.equal(listProblems(10, 2).length, 1);
  assert.equal(listProblems(10, 1).length, 0);
  clearProblems(2);
});

test("Pause-Meldung wird nicht von breiten Mustern überstimmt", () => {
  for (const reason of ["Zu viele Anfragen (429)", "LinkedIn verlangt Login", "Timeout bei der Anmeldung"]) {
    const e = explain(`[Planer] PAUSIERT (Konto 1): ${reason}`);
    assert.match(e.text, /angehalten und wartet auf dich/, reason);
  }
});

test("Programmfehler werden nicht als LinkedIn- oder Mail-Problem ausgegeben", () => {
  assert.match(explain("TypeError: Cannot read properties of undefined (reading 'signIn')").text, /unerwarteter Fehler/);
  assert.match(explain("Error: Cannot find module './x' - Module not found").text, /Etwas hat nicht geklappt/);
});

test("Pfade mit Benutzernamen (auch mit Leerzeichen, auch Unix) und Kontaktnamen verschwinden", () => {
  const r1 = redact("EBUSY: open C:\\Users\\Erika Muster\\AppData\\Roaming\\outreach\\outreach.db: gesperrt");
  assert.ok(!/Erika|Muster|AppData/.test(r1), r1);
  assert.match(r1, /gesperrt/);
  const r2 = redact("ENOENT: no such file /home/erika.muster/outreach/data.db und /Users/Erika Muster/x");
  assert.ok(!/erika|Muster|outreach\/data/i.test(r2), r2);
  // Name aus den Kontakten: auch ohne Anführungszeichen nie in der Diagnose
  const NAME = `Zacharias${RUN}`;
  db.prepare("INSERT INTO contacts (first_name, last_name) VALUES (?, 'Wolkenstein')").run(NAME);
  resetNameCache();
  recordProblem(`[Planer] ${NAME} Wolkenstein hat die Einladung abgelehnt`);
  const d = buildDiagnosis();
  assert.ok(!d.includes(NAME) && !d.includes("Wolkenstein"), "Kontaktname in der Diagnose");
  const item = listProblems(5).find((p) => p.area === "Versand");
  assert.ok(item && !/Wolkenstein/.test(item.text), "eigene Sätze mit Namen werden nicht wörtlich gezeigt");
  clearProblems();
});

test("Schwärzen trifft nur echte Geheimnisse, nicht harmlose Einstellungen", () => {
  setSetting("keyboardLayout", "windows-german");
  setSetting("inboxSettings", { keywords: "Hallo-Welt-Text" });
  const d = buildDiagnosis();
  assert.match(d, /System: /);
  assert.ok(!d.includes("[entfernt]") || !/System: \[entfernt\]/.test(d));
});

test("console.error landet im Protokoll, Absturzverhalten bleibt unverändert", () => {
  const before = process.listenerCount("uncaughtException");
  captureProblems(); captureProblems();
  assert.equal(process.listenerCount("uncaughtException"), before, "kein Fangnetz, das Abstürze verschluckt");
  clearProblems();
  const orig = process.stderr.write; process.stderr.write = (() => true) as typeof process.stderr.write;
  try { console.error("[Wochenbericht] Konto 1:", "ETIMEDOUT"); } finally { process.stderr.write = orig; }
  assert.ok(listProblems(10).some((p) => p.area === "Benachrichtigungen und Berichte"));
  clearProblems();
});

test("Diagnose-Download: Textdatei, nicht zwischenspeichern", async () => {
  const app = express(); app.use(problemsRouter);
  const srv = app.listen(0, "127.0.0.1"); await new Promise((ok) => srv.once("listening", ok));
  try {
    const port = (srv.address() as AddressInfo).port;
    const r = await fetch(`http://127.0.0.1:${port}/api/problems/diagnosis`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type") ?? "", /^text\/plain/);
    assert.match(r.headers.get("content-disposition") ?? "", /attachment; filename="Outreach-Bot-Diagnose-\d{12}\.txt"/);
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.match(await r.text(), /Outreach-Bot Diagnose/);
    const j = await (await fetch(`http://127.0.0.1:${port}/api/problems`)).json() as { items: unknown[]; recent: number };
    assert.ok(Array.isArray(j.items) && typeof j.recent === "number");
  } finally { srv.close(); }
});

test("redact entfernt Profilnamen ohne https:// und IP-Adressen", () => {
  const r = redact("navigating to linkedin.com/in/anna-mueller-12ab failed, connect ECONNREFUSED 192.168.178.23:993");
  assert.ok(!/anna|mueller|12ab|192\.168/.test(r), r);
  assert.match(r, /linkedin\.com/);
});
