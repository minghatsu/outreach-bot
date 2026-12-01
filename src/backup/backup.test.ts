import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DATA_DIR, db } from "../db.ts";
import { backupStatus, listBackups, prepareRestore, runBackup, saveBackupSettings } from "./backup.ts";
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
  assert.equal(readFileSync(path.join(extra, r.name, "dateien", "linkedin-session.json"), "utf8"), "{\"a\":1}");
  assert.equal(backupStatus().lastError, null);
  assert.throws(() => saveBackupSettings({ extraDir: "relativ/pfad" }), /vollständigen Pfad/);
});

test("Wiederherstellen: nur bekannte Namen, danach liegt die Datei zum Einspielen bereit", async () => {
  await assert.rejects(prepareRestore("lokal", "../../etc"), /Unbekannte Sicherung/);
  await assert.rejects(prepareRestore("lokal", "sicherung-2020-01-01_00-00-00"), /nicht gefunden/);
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
