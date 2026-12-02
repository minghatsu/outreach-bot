import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import path from "node:path";
import { DATA_DIR, db } from "../db.ts";
import { backupStatus, listBackups, prepareRestore, runBackup, saveBackupSettings } from "./backup.ts";
import "../remote.ts"; // legt die Tabelle remote_sessions an
import { applyPendingRestore, PENDING } from "./restore-pending.ts";

test("Sicherung enthält Datenbank und Dateien, Pfade aus der Oberfläche sind geprüft", async () => {
  db.prepare("INSERT INTO contacts (first_name, linkedin_url) VALUES ('Anna', 'https://x/anna')").run();
  writeFileSync(path.join(DATA_DIR, "linkedin-session.json"), "{\"a\":1}");
  const extra = mkdtempSync(path.join(tmpdir(), "ob-extra-"));
  saveBackupSettings({ extraDir: extra });
  const r = await runBackup();
  assert.deepEqual(r.errors, []);
  const list = listBackups();
  assert.equal(list.length, 2); // lokal + zweiter Ordner
  assert.ok(list.every((b) => b.contacts === 1));
  // Die LinkedIn-Anmeldung liegt verschlüsselt in der Sicherung, nicht im Klartext
  assert.ok(existsSync(path.join(extra, r.name, "dateien", "linkedin-session.json.enc")));
  assert.ok(!existsSync(path.join(extra, r.name, "dateien", "linkedin-session.json")));
  assert.equal(backupStatus().lastError, null);
  assert.throws(() => saveBackupSettings({ extraDir: "relativ/pfad" }), /ganzen Ordnerpfad/);
});

test("Wiederherstellen: nur bekannte Namen, danach liegt die Datei zum Einspielen bereit", async () => {
  await assert.rejects(prepareRestore("lokal", "../../etc"), /gibt es nicht\./);
  await assert.rejects(prepareRestore("lokal", "sicherung-2020-01-01_00-00-00"), /gibt es nicht mehr/);
  const b = listBackups().find((x) => x.target === "lokal")!;
  await prepareRestore("lokal", b.name);
  assert.ok(existsSync(path.join(DATA_DIR, PENDING, "outreach.db")));
  assert.ok(listBackups().some((x) => x.name.endsWith("-vorher")));
});

test("Beim Start wird die vorbereitete Datenbank eingespielt", () => {
  const d = mkdtempSync(path.join(tmpdir(), "ob-apply-"));
  writeFileSync(path.join(d, "outreach.db"), "alt");
  writeFileSync(path.join(d, "outreach.db-wal"), "wal");
  mkdirSync(path.join(d, PENDING, "dateien"), { recursive: true });
  writeFileSync(path.join(d, PENDING, "outreach.db"), "neu");
  writeFileSync(path.join(d, PENDING, "dateien", "linkedin-session.json"), "s");
  assert.equal(applyPendingRestore(d), true);
  assert.equal(readFileSync(path.join(d, "outreach.db"), "utf8"), "neu");
  assert.ok(!existsSync(path.join(d, "outreach.db-wal")));
  assert.ok(!existsSync(path.join(d, PENDING)));
  assert.equal(applyPendingRestore(d), false);
});

const warte = () => new Promise((r) => setTimeout(r, 1100)); // Sicherungsnamen sind sekundengenau

test("Zugangsdaten stehen nirgends im Klartext in der Sicherung", async () => {
  db.prepare("INSERT INTO settings (key, value) VALUES ('mailAccounts', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify([{ user: "a@b.test", pass: "GEHEIM-PASSWORT-123" }]));
  db.prepare("INSERT INTO settings (key, value) VALUES ('apiKeys', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify({ ANTHROPIC_API_KEY: "GEHEIM-SCHLUESSEL-456" }));
  writeFileSync(path.join(DATA_DIR, "linkedin-session.json"), "{\"cookie\":\"GEHEIM-COOKIE-789\"}");
  await warte();
  const { name } = await runBackup();
  const dir = path.join(DATA_DIR, "Sicherungen", name);
  const alle: string[] = [];
  const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? walk(p) : alle.push(p); } };
  walk(dir);
  for (const f of alle) {
    const inhalt = readFileSync(f).toString("latin1");
    assert.ok(!/GEHEIM-(PASSWORT-123|SCHLUESSEL-456|COOKIE-789)/.test(inhalt), `Klartext in ${f}`);
  }
  assert.ok(!alle.some((f) => f.endsWith("sicherung-schluessel.txt")), "Schlüssel liegt nicht in der Sicherung");
  assert.ok(alle.some((f) => f.endsWith("zugang.enc")));
});

test("Wiederherstellen: Zugangsdaten kommen zurück, falscher oder fehlender Schlüssel wird abgelehnt", async () => {
  const b = listBackups().find((x) => x.target === "lokal" && !x.name.endsWith("-vorher"))!;
  const keyFile = path.join(DATA_DIR, "sicherung-schluessel.txt");
  const key = readFileSync(keyFile, "utf8");
  // Neuer Laptop: Schlüsseldatei fehlt
  rmSync(keyFile);
  rmSync(path.join(DATA_DIR, PENDING), { recursive: true, force: true });
  await warte();
  await assert.rejects(prepareRestore("lokal", b.name), /Wiederherstellungs-Schlüssel/);
  await assert.rejects(prepareRestore("lokal", b.name, "1234"), /passt nicht/);
  await assert.rejects(prepareRestore("lokal", b.name, "0".repeat(64)), /passt nicht/);
  assert.ok(!existsSync(path.join(DATA_DIR, PENDING)) || !existsSync(path.join(DATA_DIR, PENDING, "outreach.db")), "bei falschem Schlüssel wird nichts vorbereitet");
  await prepareRestore("lokal", b.name, key);
  const c = new DatabaseSync(path.join(DATA_DIR, PENDING, "outreach.db"), { readOnly: true });
  const mail = (c.prepare("SELECT value FROM settings WHERE key = 'mailAccounts'").get() as { value: string }).value;
  c.close();
  assert.match(mail, /GEHEIM-PASSWORT-123/);
  assert.equal(readFileSync(path.join(DATA_DIR, PENDING, "dateien", "linkedin-session.json"), "utf8"), "{\"cookie\":\"GEHEIM-COOKIE-789\"}");
  assert.equal(readFileSync(keyFile, "utf8"), key, "Schlüssel bleibt auf dem neuen Laptop erhalten");
});

test("Alte Sicherung ohne Verschlüsselung lässt sich weiter wiederherstellen", async () => {
  const d = path.join(DATA_DIR, "Sicherungen", "sicherung-2020-01-01_00-00-00");
  mkdirSync(path.join(d, "dateien"), { recursive: true });
  const c = new DatabaseSync(path.join(d, "outreach.db"));
  c.exec("CREATE TABLE contacts (id INTEGER PRIMARY KEY); INSERT INTO contacts DEFAULT VALUES;");
  c.close();
  writeFileSync(path.join(d, "dateien", "linkedin-session.json"), "{\"alt\":true}");
  writeFileSync(path.join(d, "info.json"), JSON.stringify({ at: "2020-01-01T00:00:00.000Z", contacts: 1, bytes: 1 }));
  await warte();
  await prepareRestore("lokal", "sicherung-2020-01-01_00-00-00");
  assert.equal(readFileSync(path.join(DATA_DIR, PENDING, "dateien", "linkedin-session.json"), "utf8"), "{\"alt\":true}");
});

test("Rückfall ohne Zugangsdaten: Daten kommen zurück, Zugänge und Anmeldung nicht; alte Klartext-Sicherungen verschwinden", async () => {
  const keyFile = path.join(DATA_DIR, "sicherung-schluessel.txt");
  db.prepare("INSERT INTO remote_sessions (token_hash, expires_at) VALUES ('x', datetime('now','+1 day'))").run();
  await warte();
  const enc = await runBackup();
  assert.ok(!existsSync(path.join(DATA_DIR, "Sicherungen", "sicherung-2020-01-01_00-00-00")), "alte Klartext-Sicherung gelöscht");
  rmSync(keyFile);
  rmSync(path.join(DATA_DIR, PENDING), { recursive: true, force: true });
  await warte();
  await prepareRestore("lokal", enc.name, undefined, true);
  const c = new DatabaseSync(path.join(DATA_DIR, PENDING, "outreach.db"), { readOnly: true });
  assert.equal(c.prepare("SELECT value FROM settings WHERE key = 'mailAccounts'").get(), undefined);
  assert.equal((c.prepare("SELECT COUNT(*) AS n FROM remote_sessions").get() as { n: number }).n, 0, "Handy-Sitzungen enden");
  assert.ok((c.prepare("SELECT COUNT(*) AS n FROM contacts").get() as { n: number }).n >= 1);
  c.close();
  assert.ok(!existsSync(path.join(DATA_DIR, PENDING, "dateien", "linkedin-session.json")));
  assert.ok(!existsSync(path.join(DATA_DIR, PENDING, "dateien", "linkedin-session.json.enc")));
});
