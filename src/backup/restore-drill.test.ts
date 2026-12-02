// Wiederherstellungsübung (Schritt 40): Sicherung auf einem frischen "Laptop" einspielen und alles vergleichen.
// Läuft nur in Wegwerf-Ordnern, sendet nichts. Die Zeiten stehen in der Ausgabe.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, truncateSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const dirs: string[] = [];
const fresh = () => { const d = mkdtempSync(path.join(tmpdir(), "outreach-drill-")); dirs.push(d); return d; };
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function child(dir: string, mode: string, ...args: string[]) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ["--import", "tsx", "src/backup/drill-child.ts", mode, ...args], {
    env: { ...process.env, DATA_DIR: dir }, encoding: "utf8", timeout: 120_000,
  });
  assert.equal(r.status, 0, `${mode}: ${r.stderr}`);
  return { out: JSON.parse(r.stdout.trim().split("\n").pop()!), ms: Date.now() - t0, raw: r.stdout };
}

test("Neuer Laptop: Sicherung in leeren Datenordner kopieren, wiederherstellen, alles identisch", () => {
  const alt = fresh();
  const vorher = child(alt, "seed", "2000").out;
  assert.equal(vorher.tables.contacts.rows, 2000);
  const { out: b } = child(alt, "backup");

  // "Neuer Laptop": leerer Datenordner, nur die Sicherungsmappe wird hineinkopiert (USB-Stick, NAS)
  const neu = fresh();
  mkdirSync(path.join(neu, "Sicherungen"), { recursive: true });
  cpSync(path.join(alt, "Sicherungen", b.name), path.join(neu, "Sicherungen", b.name), { recursive: true });
  const leer = child(neu, "fingerprint").out;
  assert.equal(leer.tables.contacts.rows, 0, "frische Installation ist leer");

  const t0 = Date.now();
  child(neu, "restore");                         // Knopf "Wiederherstellen"
  const nachher = child(neu, "fingerprint");      // Neustart des Bots spielt die Sicherung ein
  const dauer = Date.now() - t0;
  assert.deepEqual(nachher.out.tables, vorher.tables, "Tabellen: Zahlen und Inhalte identisch");
  assert.equal(nachher.out.settings, vorher.settings, "Einstellungen identisch");
  assert.deepEqual(nachher.out.files, vorher.files, "Dateien identisch (Sitzung, Designs, Postausgang, zweites Konto)");
  assert.ok(!existsSync(path.join(neu, "accounts", "2", "browser-profile")), "großer Browser-Ordner wird nicht mitgesichert");
  assert.equal(child(neu, "open").out.integrity, "ok");
  console.log(`# Übung Neuer Laptop: 2000 Kontakte, Wiederherstellung bis zum Vergleich ${dauer} ms`);
});

test("Kaputtes Update: beschädigte Datenbank, Wiederherstellung am selben Ort, nichts geht verloren", () => {
  const dir = fresh();
  const vorher = child(dir, "seed", "500").out;
  child(dir, "backup");
  // Absturz/kaputtes Update: Datenbank abgeschnitten, Nebendateien weg
  truncateSync(path.join(dir, "outreach.db"), 4096);
  rmSync(path.join(dir, "outreach.db-wal"), { force: true });
  rmSync(path.join(dir, "outreach.db-shm"), { force: true });
  writeFileSync(path.join(dir, "linkedin-session.json"), "kaputt");
  // Der Bot lässt sich nicht mehr starten; Ersatz: Wiederherstellung von Hand vorbereiten wie es der Knopf tut
  const pend = path.join(dir, "wiederherstellen-vorbereitet");
  const sich = readdirSync(path.join(dir, "Sicherungen")).find((n) => /^sicherung-.*\d$/.test(n))!;
  mkdirSync(pend, { recursive: true });
  cpSync(path.join(dir, "Sicherungen", sich, "outreach.db"), path.join(pend, "outreach.db"));
  cpSync(path.join(dir, "Sicherungen", sich, "dateien"), path.join(pend, "dateien"), { recursive: true });
  const t0 = Date.now();
  const nachher = child(dir, "fingerprint");
  console.log(`# Übung kaputte Datenbank: ${Date.now() - t0} ms`);
  assert.deepEqual(nachher.out.tables, vorher.tables);
  assert.equal(nachher.out.settings, vorher.settings);
  assert.deepEqual(nachher.out.files, vorher.files);
});
