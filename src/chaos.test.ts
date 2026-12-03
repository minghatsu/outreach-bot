/**
 * Chaos-Tests (Schritt 51): Was passiert, wenn mitten im Betrieb etwas wegbricht?
 * Netz weg, Postfach hängt, Datenbank gesperrt, Festplatte voll, Absturz mitten im Ablauf, LinkedIn baut um.
 * Immer gleich geprüft: der Bot hält sicher an, sendet nichts doppelt, hält die Limits und meldet es in Klartext.
 * Es geht nichts nach außen: LinkedIn und E-Mail sind Attrappen.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DATA_DIR, db, setAccountSetting } from "./db.ts";
import * as engine from "./engine.ts";
import * as li from "./linkedin.ts";
import * as mail from "./email.ts";
import * as ausfall from "./ausfall.ts";
import { canDo, getLimits } from "./limits.ts";
import { listProblems, clearProblems } from "./problems.ts";
import { saveResults } from "./watchdog.ts";
import { chromium } from "playwright";
import { existsSync } from "node:fs";
import { setSetting, getAccountSetting } from "./db.ts";
import type { Step, StepResult } from "./types.ts";

process.env.MAIL_USER ||= "sascha@firma.de";
process.env.MAIL_PASSWORD ||= "x";
process.env.SENDER_COMPANY ||= "Muster GmbH";
process.env.SENDER_ADDRESS ||= "Musterstraße 1, 12345 Musterstadt";
process.env.DB_RETRY_MS = "5"; // Tests warten nicht auf echte Sekunden
process.env.EMAIL_MAX_TEMP_FAILURES = "3";

const initialBusyTimeout = (db.prepare("PRAGMA busy_timeout").get() as { timeout: number }).timeout;
const ALL_DAY = { start: 0, end: 24, days: [0, 1, 2, 3, 4, 5, 6] };
const noop = async () => ({ kind: "done" } as StepResult);

// ---------- Aufbau ----------
interface Ctl {
  visit: () => Promise<StepResult>;
  invite: () => Promise<StepResult>;
  message: () => Promise<StepResult>;
  mailSend: () => Promise<unknown>;
}
const sent = { visit: 0, invite: 0, message: 0, mail: 0 };
const ctl: Ctl = { visit: noop, invite: noop, message: noop, mailSend: async () => ({}) };
const seen: { paused: boolean; offline: boolean }[] = [];
const watch = () => seen.push({ paused: engine.isPaused().paused, offline: !!ausfall.offlineHold() });

li.__setLinkedInDriver({
  async visitProfile() { sent.visit++; watch(); return ctl.visit(); },
  async sendInvite() { sent.invite++; watch(); return ctl.invite(); },
  async isConnected() { return { kind: "done", connected: false }; },
  async sendMessage() { sent.message++; watch(); return ctl.message(); },
  async hasReplied() { return false; },
});
mail.__setTransportFactory(() => ({
  async sendMail() { sent.mail++; watch(); return ctl.mailSend(); },
  async verify() { return true; },
}) as never);

function fresh() {
  db.exec("DELETE FROM enrollments; DELETE FROM campaigns; DELETE FROM contacts; DELETE FROM actions; DELETE FROM blocklist");
  try { db.exec("DROP TRIGGER IF EXISTS chaos_voll"); } catch { /* ok */ }
  db.exec("PRAGMA busy_timeout = 0");
  engine.__simulateRestart();
  ausfall.__reset();
  engine.resume();
  clearProblems();
  saveResults([{ id: "message-box", label: "Nachrichtenfeld", status: "ok" }]);
  Object.assign(sent, { visit: 0, invite: 0, message: 0, mail: 0 });
  seen.length = 0;
  ctl.visit = ctl.invite = ctl.message = noop;
  ctl.mailSend = async () => ({});
  delete process.env.STEP_TIMEOUT_MS;
  setAccountSetting("limits", { workingHours: ALL_DAY, daily: { visit: 100, invite: 100, message: 100, email: 100 }, weekly: { visit: 500, invite: 500, message: 500, email: 500 }, delayMinutes: { min: 1, max: 2 } });
}

let uniq = 0;
function campaign(steps: Step[], contact: Record<string, unknown> = {}, n = 1) {
  const camp = Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES ('Chaos', ?)").run(JSON.stringify(steps)).lastInsertRowid);
  const out: { cid: number; enr: number }[] = [];
  for (let i = 0; i < n; i++) {
    const cols = { first_name: `Eva${i}`, last_name: "Test", linkedin_url: `https://www.linkedin.com/in/eva-test-${++uniq}`, email: `eva${uniq}@beispiel.de`, ...contact };
    const cid = Number(db.prepare(`INSERT INTO contacts (${Object.keys(cols).join(",")}) VALUES (${Object.keys(cols).map(() => "?").join(",")})`).run(...(Object.values(cols) as never[])).lastInsertRowid);
    const enr = Number(db.prepare("INSERT INTO enrollments (campaign_id, contact_id, next_run_at) VALUES (?,?,datetime('now','-1 minutes'))").run(camp, cid).lastInsertRowid);
    out.push({ cid, enr });
  }
  return { camp, items: out, ...out[0] };
}
const state = (enr: number) => db.prepare("SELECT state, last_error, step_index, attempts FROM enrollments WHERE id=?").get(enr) as { state: string; last_error: string | null; step_index: number; attempts: number };
const due = (enr: number) => { db.prepare("UPDATE enrollments SET next_run_at = datetime('now','-1 minutes') WHERE id = ?").run(enr); };
const okCount = (type: string) => (db.prepare("SELECT COUNT(*) n FROM actions WHERE type = ? AND ok = 1").get(type) as { n: number }).n;
const failRows = () => (db.prepare("SELECT COUNT(*) n FROM actions WHERE ok = 0").get() as { n: number }).n;
const netErr = (m: string) => new Error(`page.goto: net::${m} at https://www.linkedin.com/in/eva-test`);
const smtpErr = (code: string, message: string, command?: string) => Object.assign(new Error(message), { code, command });

after(() => { li.__setLinkedInDriver(null); mail.__setTransportFactory(null); db.exec("PRAGMA busy_timeout = 250"); });

/** Zweite Verbindung zur selben Datenbank: hält die Sperre wie ein anderes Programm (Sicherung, zweites Fenster). */
function locker() {
  const other = new DatabaseSync(path.join(DATA_DIR, "outreach.db"));
  other.exec("PRAGMA busy_timeout = 0");
  return {
    lock: () => { try { other.exec("BEGIN IMMEDIATE"); } catch (e) { if (!/within a transaction/.test((e as Error).message)) throw e; } },
    unlock: () => { try { other.exec("ROLLBACK"); } catch { /* war nicht gesperrt */ } },
    close: () => other.close(),
  };
}

// =============================================================
// 1. Netz weg
// =============================================================
test("Netz weg (LinkedIn): der Planer wartet und wiederholt, verbraucht keinen Versuch und füllt kein Fehlerprotokoll", async () => {
  fresh();
  const t = campaign([{ type: "visit" }]);
  ctl.visit = async () => { throw netErr("ERR_INTERNET_DISCONNECTED"); };
  for (let i = 0; i < 8; i++) {
    due(t.enr); ausfall.__expireHold();
    await engine.tick();
  }
  assert.equal(state(t.enr).state, "active", "nach 8 Ausfällen in Folge ist der Schritt nicht aufgegeben");
  assert.equal(state(t.enr).attempts, 0, "Versuche bleiben unberührt");
  assert.equal(okCount("visit"), 0);
  assert.equal(failRows(), 0, "kein Fehlerprotokoll für fehlendes Internet");
  assert.equal(engine.isPaused().paused, false, "der Planer ist nicht dauerhaft pausiert");
  // Während der Wartezeit passiert nichts (kein Dauerfeuer auf LinkedIn)
  const calls = sent.visit;
  due(t.enr);
  assert.equal(await engine.tick(), false);
  assert.equal(sent.visit, calls, "in der Wartezeit kein neuer Versuch");
  // Klartext-Meldung
  assert.match(listProblems().map((p) => p.text).join(" "), /Internet/);
  // Netz ist wieder da: genau ein Besuch, der Kontakt läuft normal weiter
  ctl.visit = noop;
  ausfall.__expireHold();
  assert.equal(await engine.tick(), true);
  assert.equal(state(t.enr).state, "done");
  assert.equal(okCount("visit"), 1);
});

test("Netz weg (E-Mail): kein Pausieren durch eine kurze Störung, danach genau eine Mail", async () => {
  fresh();
  const t = campaign([{ type: "email", subject: "Hallo", text: "Text" }]);
  ctl.mailSend = async () => { throw smtpErr("EDNS", "getaddrinfo ENOTFOUND smtp.ionos.de"); };
  for (let i = 0; i < 8; i++) {
    due(t.enr); ausfall.__expireHold();
    await engine.tick();
  }
  assert.equal(engine.isPaused().paused, false, "ein Netzausfall pausiert den Planer nicht für immer");
  assert.equal(state(t.enr).state, "active");
  assert.equal(okCount("email"), 0);
  ctl.mailSend = async () => ({});
  due(t.enr); ausfall.__expireHold();
  await engine.tick();
  assert.equal(state(t.enr).state, "done");
  assert.equal(okCount("email"), 1);
  due(t.enr); ausfall.__expireHold();
  await engine.tick();
  assert.equal(okCount("email"), 1, "nie zweimal");
});

test("Netz bricht beim Senden ab: unklar, ob die Mail ankam, darum nie automatisch wiederholen", async () => {
  fresh();
  const t = campaign([{ type: "email", subject: "Hallo", text: "Text" }]);
  ctl.mailSend = async () => { throw smtpErr("ECONNRESET", "Connection closed unexpectedly", "DATA"); };
  for (let i = 0; i < 4; i++) { due(t.enr); ausfall.__expireHold(); await engine.tick(); }
  assert.equal(sent.mail, 1, "genau ein Versuch");
  assert.equal(state(t.enr).state, "failed");
  assert.match(state(t.enr).last_error ?? "", /Unklar.*Gesendet/s);
});

test("Netz bricht beim Senden ab (LinkedIn): unklare Nachricht wird nicht noch einmal gesendet", async () => {
  fresh();
  const t = campaign([{ type: "message", text: "Hallo" }]);
  ctl.message = async () => ({ kind: "fail", unsure: true, detail: "Es ist unklar, ob die Nachricht angekommen ist." });
  for (let i = 0; i < 4; i++) { due(t.enr); await engine.tick(); }
  assert.equal(sent.message, 1);
  assert.equal(state(t.enr).state, "failed");
});

test("Warnung (Captcha) direkt nach dem Senden: der Schritt gilt als erledigt, nach der Pause geht nichts doppelt raus", async () => {
  fresh();
  const t = campaign([{ type: "message", text: "Hallo" }]);
  ctl.message = async () => ({ kind: "pause", detail: "LinkedIn zeigt eine Sicherheitsabfrage", delivered: true });
  await engine.tick();
  assert.equal(engine.isPaused().paused, true);
  assert.equal(state(t.enr).state, "done");
  assert.equal(okCount("message"), 1, "zählt für das Limit");
  engine.resume();
  due(t.enr);
  await engine.tick();
  assert.equal(sent.message, 1);
});

// =============================================================
// 2. Postfach hängt
// =============================================================
test("Postfach hängt: der Planer wartet nicht ewig, sendet nichts doppelt, hält an und sagt es", async () => {
  fresh();
  process.env.STEP_TIMEOUT_MS = "250";
  const t = campaign([{ type: "email", subject: "Hallo", text: "Text" }], {}, 2);
  ctl.mailSend = () => new Promise(() => {}); // antwortet nie
  const t0 = Date.now();
  await engine.tick();
  assert.ok(Date.now() - t0 < 3000, "der hängende Versand hält den Planer nicht fest");
  assert.equal(state(t.items[0].enr).state, "failed");
  assert.match(state(t.items[0].enr).last_error ?? "", /Unklar/);
  assert.equal(engine.isPaused().paused, true);
  assert.match(engine.isPaused().reason ?? "", /Postfach/);
  // Auch beim zweiten Kontakt und nach dem Weiterarbeiten: nichts geht doppelt raus, nichts hängt noch einmal
  await engine.tick();
  assert.equal(sent.mail, 1, "während der Pause wird nicht weiter versucht");
  // Postfach antwortet wieder: weiterarbeiten, erster Kontakt bleibt „unklar“ (wird nicht neu gesendet)
  ctl.mailSend = async () => ({});
  engine.resume();
  await engine.tick();
  assert.equal(state(t.items[1].enr).state, "done");
  assert.equal(sent.mail, 2);
  assert.equal(state(t.items[0].enr).state, "failed");
});

test("LinkedIn hängt bei einer Nachricht: unklar, nicht wiederholen, anhalten", async () => {
  fresh();
  process.env.STEP_TIMEOUT_MS = "250";
  const t = campaign([{ type: "message", text: "Hallo" }]);
  ctl.message = () => new Promise(() => {});
  await engine.tick();
  assert.equal(state(t.enr).state, "failed");
  assert.equal(engine.isPaused().paused, true);
  assert.match(engine.isPaused().reason ?? "", /LinkedIn/);
  engine.resume();
  due(t.enr);
  await engine.tick();
  assert.equal(sent.message, 1);
});

test("LinkedIn hängt bei einem Besuch: der Schritt kommt später wieder dran, der Planer hält an", async () => {
  fresh();
  process.env.STEP_TIMEOUT_MS = "250";
  const t = campaign([{ type: "visit" }]);
  ctl.visit = () => new Promise(() => {});
  await engine.tick();
  assert.equal(state(t.enr).state, "active");
  assert.equal(engine.isPaused().paused, true);
});

// =============================================================
// 3. Datenbank gesperrt
// =============================================================
test("Datenbank gesperrt vor dem Senden: es wird gar nichts gesendet, der Planer meldet es und macht danach weiter", async () => {
  fresh();
  const t = campaign([{ type: "message", text: "Hallo" }]);
  const l = locker();
  try {
    l.lock();
    assert.equal(await engine.tick(), false);
    assert.equal(sent.message, 0, "nichts gesendet, wenn es nicht gespeichert werden kann");
    assert.equal(engine.isPaused().paused, true);
    assert.match(engine.isPaused().reason ?? "", /gesperrt/);
    l.unlock();
    assert.equal(await engine.tick(), true);
    assert.equal(sent.message, 1);
    assert.equal(state(t.enr).state, "done");
    assert.equal(engine.isPaused().paused, false, "die Meldung verschwindet von selbst");
  } finally { l.unlock(); l.close(); }
});

test("Datenbank kurz gesperrt, während gesendet wird: das Ergebnis wird nach kurzem Warten trotzdem gespeichert", async () => {
  fresh();
  const t = campaign([{ type: "message", text: "Hallo" }]);
  process.env.DB_RETRY_MS = "60";
  const l = locker();
  try {
    ctl.message = async () => { l.lock(); setTimeout(() => l.unlock(), 100); return { kind: "done" }; };
    await engine.tick();
    assert.equal(state(t.enr).state, "done");
    assert.equal(okCount("message"), 1);
    assert.equal(sent.message, 1);
  } finally { process.env.DB_RETRY_MS = "5"; l.unlock(); l.close(); }
});

test("Datenbank bleibt gesperrt, nachdem gesendet wurde: der Planer steht, sendet nichts noch einmal und holt das Speichern nach", async () => {
  for (const kind of ["message", "email"] as const) {
    fresh();
    const t = kind === "message" ? campaign([{ type: "message", text: "Hallo" }], {}, 3) : campaign([{ type: "email", subject: "Hi", text: "Text" }], {}, 3);
    const l = locker();
    try {
      const orig = kind === "message" ? ctl.message : ctl.mailSend;
      const lockNow = async () => { l.lock(); return kind === "message" ? { kind: "done" } as StepResult : {}; };
      if (kind === "message") ctl.message = lockNow as never; else ctl.mailSend = lockNow;
      await engine.tick();
      assert.equal(engine.isPaused().paused, true);
      assert.match(engine.isPaused().reason ?? "", /gesperrt/);
      const count = kind === "message" ? () => sent.message : () => sent.mail;
      for (let i = 0; i < 5; i++) await engine.tick();
      assert.equal(count(), 1, `${kind}: solange nichts gespeichert werden kann, geht nichts weiter raus`);
      if (kind === "message") ctl.message = orig as never; else ctl.mailSend = orig;
      l.unlock();
      assert.equal(await engine.tick(), true); // holt das Speichern nach
      assert.equal(state(t.items[0].enr).state, "done", `${kind}: erster Kontakt ist gebucht`);
      assert.equal(okCount(kind === "message" ? "message" : "email"), 1, `${kind}: genau einmal gezählt`);
      assert.equal(engine.isPaused().paused, false);
      for (let i = 0; i < 4; i++) await engine.tick();
      assert.equal(count(), 3, `${kind}: danach arbeiten die anderen weiter, jeder genau einmal`);
    } finally { l.unlock(); l.close(); }
  }
});

// =============================================================
// 4. Festplatte voll
// =============================================================
test("Festplatte voll nach dem Senden: der Planer steht, nichts geht doppelt raus, Klartext-Meldung, danach weiter", async () => {
  for (const kind of ["message", "email"] as const) {
    fresh();
    const t = kind === "message" ? campaign([{ type: "message", text: "Hallo" }], {}, 2) : campaign([{ type: "email", subject: "Hi", text: "Text" }], {}, 2);
    db.exec("CREATE TRIGGER chaos_voll BEFORE INSERT ON actions BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
    const count = kind === "message" ? () => sent.message : () => sent.mail;
    await engine.tick();
    assert.equal(engine.isPaused().paused, true);
    assert.match(engine.isPaused().reason ?? "", /Festplatte ist voll/);
    for (let i = 0; i < 4; i++) await engine.tick();
    assert.equal(count(), 1, `${kind}: nichts doppelt`);
    assert.equal(state(t.items[0].enr).state, "active", "nichts halb gespeichert");
    db.exec("DROP TRIGGER chaos_voll");
    await engine.tick();
    assert.equal(state(t.items[0].enr).state, "done");
    assert.equal(okCount(kind === "message" ? "message" : "email"), 1);
    assert.equal(engine.isPaused().paused, false);
    await engine.tick();
    assert.equal(count(), 2);
  }
});

test("Festplatte voll mitten im Speichern: Aktion und Fortschritt werden nur zusammen gespeichert", async () => {
  fresh();
  const t = campaign([{ type: "visit" }, { type: "visit" }]);
  // Die Aktion lässt sich eintragen, der Fortschritt nicht: beides muss zurückgerollt werden
  db.exec("CREATE TRIGGER chaos_voll BEFORE UPDATE ON enrollments BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
  await engine.tick();
  assert.equal(okCount("visit"), 0, "kein Eintrag ohne Fortschritt");
  assert.equal(state(t.enr).step_index, 0);
  db.exec("DROP TRIGGER chaos_voll");
  await engine.tick();
  assert.equal(okCount("visit"), 1);
  assert.equal(state(t.enr).step_index, 1);
});

// =============================================================
// 5. Absturz mitten im Ablauf (echter Prozess, hart beendet)
// =============================================================
const dirs: string[] = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
function crashRun(type: string, mode: string, dir: string) {
  return spawnSync(process.execPath, ["--import", "tsx", "src/dauerlauf/crash-child.ts", mode, type], {
    env: { ...process.env, DATA_DIR: dir, MAIL_USER: "sascha@firma.de", MAIL_PASSWORD: "x" }, encoding: "utf8",
  });
}
for (const type of ["message", "invite", "email"]) {
  for (const where of ["crash", "crash-saving"]) {
    test(`Absturz (${where === "crash" ? "gleich nach dem Senden" : "mitten im Speichern"}, ${type}): nach dem Neustart genau einmal gesendet, Limit gezählt`, () => {
      const dir = mkdtempSync(path.join(tmpdir(), "outreach-chaos-")); dirs.push(dir);
      const first = crashRun(type, where, dir);
      assert.ok(first.signal === "SIGKILL" || first.status !== 0, "der erste Lauf bricht hart ab: " + first.stderr);
      const second = crashRun(type, "restart", dir);
      assert.equal(second.status, 0, second.stderr);
      const lines = readFileSync(path.join(dir, "gesendet.log"), "utf8").trim().split("\n");
      assert.equal(lines.length, 1, "genau eine Aktion: " + lines.join(" / "));
      const out = JSON.parse(second.stdout.trim().split("\n").pop()!);
      assert.equal(out.state, "failed");
      assert.match(out.last_error, /Unklar/);
      assert.equal(out.counted, 1, "zählt zur Sicherheit für das Tageslimit");
    });
  }
}

// =============================================================
// 6. LinkedIn baut um
// =============================================================
test("LinkedIn baut die Seite um: nichts gesendet, nichts gezählt, Limit bleibt frei, nach drei Versuchen klar abgebrochen", async () => {
  fresh();
  const t = campaign([{ type: "message", text: "Hallo" }]);
  ctl.message = async () => ({ kind: "fail", detail: "Das Chatfenster dieser Person war nicht eindeutig, deshalb wurde nichts gesendet." });
  for (let i = 0; i < 5; i++) { due(t.enr); await engine.tick(); }
  assert.equal(sent.message, 3, "genau drei Versuche, dann ist Schluss");
  assert.equal(state(t.enr).state, "failed");
  assert.equal(okCount("message"), 0, "nichts als gesendet gezählt");
  assert.equal(canDo("message", getLimits()), true, "Limit wurde nicht verbraucht");
  assert.match(listProblems().map((p) => p.text).join(" "), /LinkedIn-Nachricht nicht ausgeführt|nicht ausgeführt/);
});

test("Wächter meldet einen Umbau: LinkedIn-Schritte warten, E-Mail läuft weiter, nach der Anpassung geht es wieder", async () => {
  fresh();
  const a = campaign([{ type: "message", text: "Hallo" }]);
  const b = campaign([{ type: "email", subject: "Hi", text: "Text" }]);
  saveResults([{ id: "message-box", label: "Nachrichtenfeld", status: "broken" }]);
  await engine.tick();
  assert.equal(sent.message, 0, "gesperrt");
  assert.equal(sent.mail, 1, "E-Mail ist unabhängig");
  assert.equal(state(a.enr).state, "active", "wartet, wird nicht abgebrochen");
  assert.equal(state(b.enr).state, "done");
  await engine.tick();
  assert.equal(sent.message, 0);
  saveResults([{ id: "message-box", label: "Nachrichtenfeld", status: "ok" }]);
  await engine.tick();
  assert.equal(sent.message, 1);
  assert.equal(state(a.enr).state, "done");
});

// =============================================================
// 6b. Nachbesserungen aus der Abnahme
// =============================================================
test("Verbindung verweigert ist kein Internetausfall: zählt als Einstellungsfehler, der Planer pausiert nach drei Versuchen", async () => {
  fresh();
  assert.equal(ausfall.isNetworkError("connect ECONNREFUSED 127.0.0.1:587"), false);
  assert.equal(ausfall.isNetworkError("page.goto: net::ERR_CONNECTION_REFUSED at https://x"), false);
  assert.equal(ausfall.isNetworkError("ECONNECTION: connect ECONNREFUSED smtp.ionos.de:25"), false);
  assert.equal(ausfall.isNetworkError("getaddrinfo ENOTFOUND smtp.ionos.de"), true);
  assert.equal(ausfall.isNetworkError("getaddrinfo ENOTFOUND smtp.ionos.de; connect ECONNREFUSED ::1:587"), true, "gemischte Meldung: ein klares Netzzeichen genügt");
  const t = campaign([{ type: "email", subject: "Hi", text: "Text" }]);
  ctl.mailSend = async () => { throw smtpErr("ECONNECTION", "connect ECONNREFUSED smtp.ionos.de:25"); };
  for (let i = 0; i < 3; i++) { due(t.enr); await engine.tick(); }
  assert.equal(ausfall.offlineHold(), null, "kein Warten wegen Internet");
  assert.equal(engine.isPaused().paused, true, "nach drei Fehlern hält der Planer an und nennt die Einstellungen");
  assert.match(engine.isPaused().reason ?? "", /Postfach/);
});

test("Wartezeit nach einem Ausfall beginnt beim nächsten Ausfall wieder bei einer Minute", async () => {
  fresh();
  const t = campaign([{ type: "visit" }], {}, 2);
  ctl.visit = async () => { throw netErr("ERR_INTERNET_DISCONNECTED"); };
  const hold = () => Math.round(((ausfall.offlineHold()?.until ?? 0) - Date.now()) / 60_000);
  await engine.tick(); assert.equal(hold(), 1);
  ausfall.__expireHold(); due(t.items[0].enr); await engine.tick(); assert.equal(hold(), 2);
  ausfall.__expireHold(); due(t.items[0].enr); await engine.tick(); assert.equal(hold(), 5);
  // Das Netz ist zurück und ein Schritt gelingt, auch bei einem anderen Kontakt
  ctl.visit = noop;
  ausfall.__expireHold(); await engine.tick();
  // Neuer Ausfall: wieder eine Minute, nicht zehn
  ctl.visit = async () => { throw netErr("ERR_INTERNET_DISCONNECTED"); };
  due(t.items[0].enr); due(t.items[1].enr); await engine.tick();
  assert.equal(hold(), 1);
});

test("Absturz vor dem Senden: der Kontakt gilt in anderen Kampagnen nicht als angeschrieben, das Limit zählt trotzdem", async () => {
  fresh();
  const a = campaign([{ type: "message", text: "A" }]);
  setSetting("inflight", { enrollmentId: a.enr, stepIndex: 0 }); // Vermerk steht, die Aktion lief nie
  engine.__simulateRestart();
  assert.equal(state(a.enr).state, "failed");
  assert.equal(okCount("message"), 1, "zählt zur Sicherheit für das Limit");
  assert.equal((db.prepare("SELECT COUNT(*) n FROM actions WHERE contact_id IS NOT NULL").get() as { n: number }).n, 0, "ohne Bezug zum Kontakt");
  const k = Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES ('Zweite', ?)").run(JSON.stringify([{ type: "message", text: "B" }])).lastInsertRowid);
  const e2 = Number(db.prepare("INSERT INTO enrollments (campaign_id, contact_id, next_run_at) VALUES (?,?,datetime('now','-1 minutes'))").run(k, a.cid).lastInsertRowid);
  await engine.tick();
  assert.equal(sent.message, 1, "in der zweiten Kampagne wird der Kontakt angeschrieben");
  assert.equal(state(e2).state, "done");
});

test("Datenbank wartet nur kurz auf eine Sperre (die Oberfläche friert nicht ein)", () => {
  assert.ok(initialBusyTimeout > 0 && initialBusyTimeout <= 500, `Wartezeit ${initialBusyTimeout} ms`);
});

test("Ein-/Ausgabefehler und „nur lesbar“ gelten als Speicherproblem", async () => {
  for (const m of ["disk I/O error", "attempt to write a readonly database", "SQLITE_IOERR_WRITE", "unable to open database file"]) {
    assert.equal(ausfall.storageKind(new Error(m)), "io", m);
  }
  assert.equal(ausfall.storageKind(Object.assign(new Error("x"), { errcode: 522 })), "io", "erweiterte Fehlernummer");
  assert.equal(ausfall.storageKind(new Error("Syntaxfehler")), null);
  fresh();
  const t = campaign([{ type: "message", text: "Hallo" }], {}, 2);
  db.exec("CREATE TRIGGER chaos_voll BEFORE INSERT ON actions BEGIN SELECT RAISE(ABORT, 'attempt to write a readonly database'); END");
  await engine.tick();
  assert.equal(engine.isPaused().paused, true);
  assert.match(engine.isPaused().reason ?? "", /nicht beschreiben/);
  for (let i = 0; i < 3; i++) await engine.tick();
  assert.equal(sent.message, 1);
  db.exec("DROP TRIGGER chaos_voll");
  await engine.tick();
  assert.equal(state(t.items[0].enr).state, "done");
  assert.equal(engine.isPaused().paused, false);
});

test("Captcha-Warnung bei Speicherausfall geht nicht verloren (Schritt und direkter Aufruf)", async () => {
  fresh();
  const t = campaign([{ type: "visit" }]);
  ctl.visit = async () => ({ kind: "pause", detail: "LinkedIn zeigt ein Captcha" });
  db.exec("CREATE TRIGGER chaos_voll BEFORE INSERT ON actions BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
  await engine.tick();
  db.exec("DROP TRIGGER chaos_voll");
  ctl.visit = noop;
  await engine.tick(); // speichert das liegengebliebene Ergebnis samt Pause
  assert.deepEqual(getAccountSetting("pause", { paused: false }).paused, true);
  assert.match(String(getAccountSetting("pause", { reason: "" }).reason), /Captcha/);
  assert.equal(sent.visit, 1, "nach der Pause keine zweite Anfrage");
  void t;
  // Direkter Aufruf (z. B. aus dem Wächter), während nichts gespeichert werden kann
  engine.resume();
  db.exec("CREATE TRIGGER chaos_voll BEFORE INSERT ON settings BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
  db.exec("CREATE TRIGGER chaos_voll2 BEFORE UPDATE ON settings BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
  engine.pause("Sicherheitsabfrage beim Zurückziehen");
  assert.equal(engine.isPaused().paused, true, "die Pause gilt sofort, auch ungespeichert");
  assert.match(engine.isPaused().reason ?? "", /Sicherheitsabfrage/);
  db.exec("DROP TRIGGER chaos_voll; DROP TRIGGER chaos_voll2");
  await engine.tick();
  assert.equal(getAccountSetting("pause", { paused: false }).paused, true, "nach dem Speichern steht die Pause in der Datenbank");
  engine.resume();
  assert.equal(engine.isPaused().paused, false);
});

type Br = Awaited<ReturnType<typeof chromium.launch>>;
async function launchBr(t: import("node:test").TestContext): Promise<Br | null> {
  const exe = ["/opt/pw-browsers/chromium"].find((x) => existsSync(x));
  try { return await chromium.launch(exe ? { executablePath: exe } : {}); }
  catch { t.skip("Kein Browser installiert"); return null; }
}
test("Senden-Knopf: erst nach dem Klick gilt die Nachricht als möglicherweise gesendet", async (t) => {
  const br = await launchBr(t); if (!br) return;
  try {
    const p = await br.newPage();
    // Knopf bleibt ausgegraut: nichts wurde geklickt
    await p.setContent(`<form class=msg-form><div role=textbox contenteditable=true id=box>Hi</div><button class="msg-form__send-button" disabled>Senden</button></form>`);
    let dispatched = 0;
    const r1 = await li.submitTypedMessage(p.locator("form.msg-form"), p.locator("#box"), true, () => { dispatched++; });
    assert.equal(r1?.kind, "fail");
    assert.equal(dispatched, 0, "vor dem Klick gescheitert, nichts gesendet");
    assert.ok(!r1?.unsure);
    // Knopf klappt, das Feld bleibt gefüllt: unklar
    await p.setContent(`<form class=msg-form><div role=textbox contenteditable=true id=box>Hi</div><button type=button class="msg-form__send-button">Senden</button></form>`);
    dispatched = 0;
    const r2 = await li.submitTypedMessage(p.locator("form.msg-form"), p.locator("#box"), true, () => { dispatched++; });
    assert.equal(dispatched, 1);
    assert.equal(r2?.unsure, true);
  } finally { await br.close(); }
});

// =============================================================
// 7. Zufalls-Chaos: viele Störungen gemischt, Regeln müssen immer gelten
// =============================================================
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("Zufalls-Chaos: bei beliebigen Störungen geht nie etwas doppelt raus, nie über das Limit, nie während einer Pause", async () => {
  for (let seed = 1; seed <= 25; seed++) {
    const r = rng(seed * 7919);
    fresh();
    setAccountSetting("limits", { workingHours: ALL_DAY, daily: { visit: 100, invite: 100, message: 5, email: 4 }, weekly: { visit: 500, invite: 500, message: 50, email: 50 }, delayMinutes: { min: 1, max: 2 } });
    const t = campaign([{ type: "message", text: "Hallo" }, { type: "email", subject: "Hi", text: "Text" }], {}, 8);
    const l = locker();
    const fault = () => r() < 0.55 ? "ok" : (["netz", "netz", "vorher", "unklar-ausgeliefert", "unklar-weg"] as const)[Math.floor(r() * 5)];
    // Zuordnung Nachricht zu Kontakt: über den Aufruf der Attrappe geht es nur per Zähler; je Kontakt zählen wir in der Datenbank
    const msgByContact = new Map<number, number>();
    li.__setLinkedInDriver({
      async visitProfile() { sent.visit++; return { kind: "done" }; },
      async sendInvite() { sent.invite++; return { kind: "done" }; },
      async isConnected() { return { kind: "done", connected: false }; },
      async sendMessage(url) {
        sent.message++; watch();
        const f = fault();
        if (f === "netz") throw netErr("ERR_CONNECTION_RESET");
        if (f === "vorher") return { kind: "fail", detail: "Das Chatfenster dieser Person war nicht eindeutig, deshalb wurde nichts gesendet." };
        msgByContact.set(Number(url.split("-").pop()), (msgByContact.get(Number(url.split("-").pop())) ?? 0) + 1);
        if (f === "unklar-ausgeliefert" || f === "unklar-weg") return { kind: "fail", unsure: true, detail: "Es ist unklar, ob die Nachricht angekommen ist." };
        return { kind: "done" };
      },
      async hasReplied() { return false; },
    });
    const mailByTo = new Map<string, number>();
    mail.__setTransportFactory(() => ({
      async sendMail(o: { to: string }) {
        sent.mail++; watch();
        const f = fault();
        if (f === "netz") throw smtpErr("EDNS", "getaddrinfo ENOTFOUND smtp.ionos.de");
        if (f === "vorher") throw smtpErr("EAUTH_NOT", "451 4.3.0 Temporary failure, try again later");
        mailByTo.set(o.to, (mailByTo.get(o.to) ?? 0) + 1);
        if (f === "unklar-ausgeliefert" || f === "unklar-weg") throw smtpErr("ECONNRESET", "read ECONNRESET", "DATA");
        return {};
      },
      async verify() { return true; },
    }) as never);

    for (let round = 0; round < 70; round++) {
      const x = r();
      if (x < 0.10) { l.lock(); }
      else if (x < 0.20) l.unlock();
      else if (x < 0.26) { try { db.exec("CREATE TRIGGER chaos_voll BEFORE INSERT ON actions BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END"); } catch { /* gab es schon */ } }
      else if (x < 0.34) { try { db.exec("DROP TRIGGER IF EXISTS chaos_voll"); } catch { /* gesperrt */ } }
      else if (x < 0.38) engine.__simulateRestart();
      else if (x < 0.42) ausfall.__expireHold();
      else if (x < 0.46) { try { engine.resume(); } catch { /* gesperrt */ } }
      if (r() < 0.5) { try { db.exec("UPDATE enrollments SET next_run_at = datetime('now','-1 minutes') WHERE state = 'active'"); } catch { /* gesperrt */ } }
      try { await engine.tick(); } catch (e) { assert.fail(`[seed ${seed}, Runde ${round}] tick darf nie abstürzen: ${(e as Error).message}`); }
    }
    // Aufräumen: alle Störungen weg, der Planer darf alles nachholen
    l.unlock(); l.close();
    db.exec("DROP TRIGGER IF EXISTS chaos_voll");
    ctl.visit = noop;
    for (let i = 0; i < 40; i++) {
      engine.resume(); ausfall.__expireHold();
      db.exec("UPDATE enrollments SET next_run_at = datetime('now','-1 minutes') WHERE state = 'active'");
      await engine.tick();
    }
    const where = `[seed ${seed}]`;
    for (const [id, k] of msgByContact) assert.ok(k <= 1, `${where} LinkedIn-Nachricht an Kontakt ${id} ging ${k}-mal raus`);
    for (const [to, k] of mailByTo) assert.ok(k <= 1, `${where} E-Mail an ${to} ging ${k}-mal raus`);
    assert.ok([...msgByContact.values()].reduce((a, b) => a + b, 0) <= 5, `${where} Tageslimit Nachrichten überschritten`);
    assert.ok([...mailByTo.values()].reduce((a, b) => a + b, 0) <= 4, `${where} Tageslimit E-Mails überschritten`);
    assert.ok(seen.every((s) => !s.paused && !s.offline), `${where} es wurde etwas gesendet, obwohl der Planer pausiert war oder wartete`);
    assert.equal(engine.isPaused().paused, false, `${where} der Planer hängt am Ende nicht fest`);
  }
});

test("Zeit läuft ab, während der Schritt noch auf den Browser wartet: er wird später nicht mehr gestartet", async () => {
  const scope: li.StepScope = { aborted: false, started: true };
  let ran = 0;
  let release!: () => void;
  const blocker = li.exclusive(() => new Promise<void>((r) => { release = r; }));
  const queued = li.runInScope(scope, () => li.exclusive(async () => { ran++; }));
  assert.equal(scope.started, false);
  scope.aborted = true; // Zeitüberschreitung des Planers
  release();
  await blocker;
  await assert.rejects(queued, /nicht gestartet/);
  assert.equal(ran, 0, "die wartende Aktion läuft nie");
  // Danach geht die Warteschlange normal weiter
  await li.exclusive(async () => { ran++; });
  assert.equal(ran, 1);
});
