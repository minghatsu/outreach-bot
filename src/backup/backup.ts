// Tägliche Sicherung der Bot-Daten (Datenbank, LinkedIn-Sitzung, eigene Designs, Postausgang).
// Ziel 1: Ordner "Sicherungen" im Datenordner. Ziel 2 (optional): beliebiger Ordner, z. B. NAS-Freigabe.
import { DatabaseSync } from "node:sqlite";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DATA_DIR, db, getSetting, setSetting } from "../db.ts";
import { EXTRA_DIRS, PENDING } from "./restore-pending.ts";
import { decrypt, encrypt, ensureKey, formatKey, KEY_FILE, keyId, KeyNeededError, loadKey, parseKey, saveKey } from "./crypto.ts";

export type TargetId = "lokal" | "extra";
export interface BackupSettings { extraDir: string; keep: number; enabled: boolean }
export interface BackupInfo { target: TargetId; name: string; at: string; bytes: number; contacts: number }
interface State { lastOk?: string; lastError?: string; lastRun?: string }

const NAME_RE = /^sicherung-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(-vorher)?$/;
// Zugangsdaten: kommen nie im Klartext in die Sicherung, sondern verschlüsselt in "zugang.enc" bzw. "*.enc"
const SECRET_SETTINGS = ["mailAccounts", "apiKeys", "remotePassword", "extToken", "vapid", "emailUnsubscribeSecret"];
const SESSION_FILE = "linkedin-session.json";
const LOCAL_DIR = () => path.join(DATA_DIR, "Sicherungen");

const backupSettings = (): BackupSettings => ({ extraDir: "", keep: 14, enabled: true, ...getSetting<Partial<BackupSettings>>("backup", {}) });
const state = (): State => getSetting<State>("backupState", {});
const patchState = (p: State) => setSetting("backupState", { ...state(), ...p });

export function saveBackupSettings(p: Partial<BackupSettings>): BackupSettings {
  const cur = backupSettings();
  const next = { ...cur };
  if (typeof p.enabled === "boolean") next.enabled = p.enabled;
  if (p.keep !== undefined) next.keep = Math.min(60, Math.max(3, Math.round(Number(p.keep)) || 14));
  if (typeof p.extraDir === "string") {
    const d = p.extraDir.trim().replace(/^"|"$/g, "");
    if (d && !path.isAbsolute(d)) throw new Error("Bitte gib den ganzen Ordnerpfad an, mit dem Laufwerksbuchstaben am Anfang.");
    if (d) {
      const probe = path.join(d, `.test-${process.pid}`);
      try { mkdirSync(d, { recursive: true }); writeFileSync(probe, "ok"); rmSync(probe, { force: true }); }
      catch { throw new Error("In diesen Ordner lässt sich nichts speichern. Bitte prüfe, ob das Laufwerk angeschlossen ist, oder wähle einen anderen Ordner."); }
    }
    next.extraDir = d;
  }
  setSetting("backup", next);
  return next;
}

function targetDir(t: TargetId): string | null {
  if (t === "lokal") return LOCAL_DIR();
  const d = backupSettings().extraDir;
  return d || null;
}
const targets = (): TargetId[] => (backupSettings().extraDir ? ["lokal", "extra"] : ["lokal"]);

function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

function checkDb(file: string): number {
  const c = new DatabaseSync(file, { readOnly: true });
  try {
    const r = c.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
    if (r.integrity_check !== "ok") throw new Error("Diese Sicherung ist beschädigt. Bitte wähle eine ältere Sicherung.");
    return (c.prepare("SELECT COUNT(*) AS n FROM contacts").get() as { n: number }).n;
  } finally { c.close(); }
}

function dirBytes(dir: string): number {
  let n = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    n += e.isDirectory() ? dirBytes(p) : statSync(p).size;
  }
  return n;
}

interface Secrets { settings: { key: string; value: string }[]; webhooks: { id: number; secret: string }[] }

/** Nimmt die Zugangsdaten aus der Datenbank-Kopie heraus und gibt sie zurück (zum Verschlüsseln). */
function stripSecrets(file: string): Secrets {
  const c = new DatabaseSync(file);
  try {
    const where = SECRET_SETTINGS.map(() => "key = ? OR key LIKE ?").join(" OR ");
    const args = SECRET_SETTINGS.flatMap((k) => [k, `${k}:%`]);
    const settings = c.prepare(`SELECT key, value FROM settings WHERE ${where}`).all(...args) as Secrets["settings"];
    c.prepare(`DELETE FROM settings WHERE ${where}`).run(...args);
    let webhooks: Secrets["webhooks"] = [];
    try {
      webhooks = c.prepare("SELECT id, secret FROM integration_webhooks WHERE secret IS NOT NULL AND secret != ''").all() as Secrets["webhooks"];
      c.exec("UPDATE integration_webhooks SET secret = NULL");
    } catch { /* Tabelle gibt es nicht */ }
    c.exec("VACUUM"); // gelöschte Werte auch aus freien Seiten entfernen
    return { settings: settings.map((r) => ({ key: r.key, value: r.value })), webhooks: webhooks.map((r) => ({ id: Number(r.id), secret: r.secret })) };
  } finally { c.close(); }
}

/** Baut die Sicherung in einem Zwischenordner und gibt ihn zurück. */
function build(tmp: string): { contacts: number } {
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(path.join(tmp, "dateien"), { recursive: true });
  // Konsistenter Schnappschuss, auch während der Bot arbeitet
  db.prepare("VACUUM INTO ?").run(path.join(tmp, "outreach.db"));
  const key = ensureKey();
  writeFileSync(path.join(tmp, "zugang.enc"), encrypt(key, Buffer.from(JSON.stringify(stripSecrets(path.join(tmp, "outreach.db"))))));
  const contacts = checkDb(path.join(tmp, "outreach.db"));
  const copyFile = (from: string, toDir: string, name: string) => {
    if (name === SESSION_FILE) writeFileSync(path.join(toDir, name + ".enc"), encrypt(key, readFileSync(from)));
    else cpSync(from, path.join(toDir, name));
  };
  for (const e of readdirSync(DATA_DIR, { withFileTypes: true })) {
    if (e.isFile() && e.name === KEY_FILE) continue; // der Schlüssel gehört nie in die Sicherung
    if (e.isFile() && !e.name.startsWith("outreach.db")) copyFile(path.join(DATA_DIR, e.name), path.join(tmp, "dateien"), e.name);
    else if (e.isDirectory() && EXTRA_DIRS.includes(e.name)) cpSync(path.join(DATA_DIR, e.name), path.join(tmp, "dateien", e.name), { recursive: true });
  }
  // Weitere LinkedIn-Konten: nur die gesicherte Anmeldung, nicht den großen Browser-Ordner
  const accDir = path.join(DATA_DIR, "accounts");
  if (existsSync(accDir)) {
    for (const a of readdirSync(accDir, { withFileTypes: true })) {
      const f = path.join(accDir, a.name, SESSION_FILE);
      if (a.isDirectory() && existsSync(f)) {
        mkdirSync(path.join(tmp, "dateien", "accounts", a.name), { recursive: true });
        copyFile(f, path.join(tmp, "dateien", "accounts", a.name), SESSION_FILE);
      }
    }
  }
  writeFileSync(path.join(tmp, "info.json"), JSON.stringify({ at: new Date().toISOString(), contacts, bytes: dirBytes(tmp), verschluesselt: true, schluessel: keyId(key) }));
  return { contacts };
}

/** Alte Sicherungen ohne Verschlüsselung (Klartext-Zugangsdaten) löschen, sobald eine verschlüsselte da ist. */
function dropPlain(dir: string): void {
  const names = readdirSync(dir).filter((n) => NAME_RE.test(n));
  const plain = (n: string) => !existsSync(path.join(dir, n, "zugang.enc"));
  if (!names.some((n) => !plain(n) && !n.endsWith("-vorher"))) return;
  for (const n of names) if (plain(n)) rmSync(path.join(dir, n), { recursive: true, force: true });
}

function prune(dir: string, keep: number): void {
  const names = readdirSync(dir).filter((n) => NAME_RE.test(n) && !n.endsWith("-vorher")).sort();
  for (const n of names.slice(0, Math.max(0, names.length - keep))) rmSync(path.join(dir, n), { recursive: true, force: true });
  // Aufräumen von Resten abgebrochener Läufe
  for (const n of readdirSync(dir)) if (n.startsWith(".tmp-")) rmSync(path.join(dir, n), { recursive: true, force: true });
  const old = readdirSync(dir).filter((n) => n.endsWith("-vorher")).sort();
  for (const n of old.slice(0, Math.max(0, old.length - 3))) rmSync(path.join(dir, n), { recursive: true, force: true });
}

let running = false;
export async function runBackup(suffix = ""): Promise<{ name: string; errors: string[] }> {
  if (running) throw new Error("Es läuft gerade schon eine Sicherung. Bitte warte, bis sie fertig ist.");
  running = true;
  const name = `sicherung-${stamp()}${suffix}`;
  const errors: string[] = [];
  try {
    const ld = LOCAL_DIR();
    mkdirSync(ld, { recursive: true });
    const tmp = path.join(ld, `.tmp-${name}`);
    build(tmp);
    renameSync(tmp, path.join(ld, name));
    prune(ld, backupSettings().keep);
    if (!suffix) dropPlain(ld);
    const extra = targetDir("extra");
    if (extra) {
      try {
        mkdirSync(extra, { recursive: true });
        const t2 = path.join(extra, `.tmp-${name}`);
        rmSync(t2, { recursive: true, force: true });
        cpSync(path.join(ld, name), t2, { recursive: true });
        renameSync(t2, path.join(extra, name));
        prune(extra, backupSettings().keep);
        if (!suffix) dropPlain(extra);
      } catch (e) { errors.push(`Zweiter Ordner: ${(e as Error).message}`); }
    }
    // Der lokale Teil hat geklappt; ein Fehler im zweiten Ordner wird extra gemeldet
    patchState({ lastRun: new Date().toISOString(), lastOk: new Date().toISOString(), lastError: errors.join(" ") || undefined });
    return { name, errors };
  } catch (e) {
    patchState({ lastRun: new Date().toISOString(), lastError: (e as Error).message });
    throw e;
  } finally { running = false; }
}

export function listBackups(): BackupInfo[] {
  const out: BackupInfo[] = [];
  for (const t of targets()) {
    const dir = targetDir(t);
    if (!dir || !existsSync(dir)) continue;
    let names: string[] = [];
    try { names = readdirSync(dir).filter((n) => NAME_RE.test(n)); } catch { continue; }
    for (const name of names) {
      try {
        const i = JSON.parse(readFileSync(path.join(dir, name, "info.json"), "utf8")) as { at: string; bytes: number; contacts: number };
        out.push({ target: t, name, at: i.at, bytes: i.bytes, contacts: i.contacts });
      } catch { /* unvollständig, überspringen */ }
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

export function backupStatus() {
  const s = state();
  const extra = backupSettings().extraDir;
  return { keyShown: getSetting<boolean>("backupKeyShown", false), settings: backupSettings(), localDir: LOCAL_DIR(), extraReachable: extra ? existsSync(extra) : null, lastOk: s.lastOk ?? null, lastError: s.lastError ?? null, backups: listBackups() };
}

/** Bereitet die Wiederherstellung vor. Eingespielt wird sie beim nächsten Start (restore-pending.ts). */
export async function prepareRestore(target: TargetId, name: string, keyText?: string, ohneZugang = false): Promise<void> {
  if (!NAME_RE.test(name) || (target !== "lokal" && target !== "extra")) throw new Error("Diese Sicherung gibt es nicht. Bitte wähle eine aus der Liste.");
  const dir = targetDir(target);
  if (!dir) throw new Error("Diese Sicherung gibt es nicht. Bitte wähle eine aus der Liste.");
  const src = path.join(dir, name);
  if (!existsSync(path.join(src, "outreach.db"))) throw new Error("Diese Sicherung gibt es nicht mehr. Bitte lade die Liste neu.");
  checkDb(path.join(src, "outreach.db"));
  // Geschützte Sicherung: Schlüssel von diesem Laptop oder der eingegebene vom alten Laptop. Alte Sicherungen ohne Schutz gehen wie bisher.
  let key: Buffer | null = null;
  const geschuetzt = existsSync(path.join(src, "zugang.enc"));
  if (geschuetzt && !ohneZugang) {
    const typed = keyText?.trim() ? parseKey(keyText) : null;
    if (keyText?.trim() && !typed) throw new KeyNeededError(true);
    key = typed ?? loadKey();
    if (!key) throw new KeyNeededError();
    decrypt(key, readFileSync(path.join(src, "zugang.enc"))); // früh prüfen, bevor etwas angefasst wird
    if (!loadKey()) saveKey(key); // neuer Laptop: den eingegebenen Schlüssel behalten, damit auch die nächsten Sicherungen dazu passen
  }
  // Sicherheitsnetz: aktuellen Stand vorher sichern
  await runBackup("-vorher");
  const pend = path.join(DATA_DIR, PENDING);
  rmSync(pend, { recursive: true, force: true });
  mkdirSync(pend, { recursive: true });
  if (existsSync(path.join(src, "dateien"))) cpSync(path.join(src, "dateien"), path.join(pend, "dateien"), { recursive: true });
  cpSync(path.join(src, "outreach.db"), path.join(pend, "outreach.db.tmp"));
  if (geschuetzt && ohneZugang) {
    dropLockedFiles(path.join(pend, "dateien")); // Rückfall: Zugänge und LinkedIn-Anmeldung neu eintragen
    // Handy-Passwort fehlt jetzt, darum enden auch alle gespeicherten Handy-Sitzungen
    const c = new DatabaseSync(path.join(pend, "outreach.db.tmp"));
    try { c.exec("DELETE FROM remote_sessions"); } catch { /* Tabelle fehlt in sehr alten Sicherungen */ } finally { c.close(); }
  }
  if (key) {
    restoreSecrets(key, path.join(src, "zugang.enc"), path.join(pend, "outreach.db.tmp"));
    unlockFiles(key, path.join(pend, "dateien"));
  }
  renameSync(path.join(pend, "outreach.db.tmp"), path.join(pend, "outreach.db"));
}

function restoreSecrets(key: Buffer, encFile: string, dbFile: string): void {
  const sec = JSON.parse(decrypt(key, readFileSync(encFile)).toString("utf8")) as Secrets;
  const c = new DatabaseSync(dbFile);
  try {
    const ins = c.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    for (const r of sec.settings) ins.run(r.key, r.value);
    for (const w of sec.webhooks) c.prepare("UPDATE integration_webhooks SET secret = ? WHERE id = ?").run(w.secret, w.id);
  } finally { c.close(); }
}

function dropLockedFiles(dir: string): void {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) dropLockedFiles(p);
    else if (e.name.endsWith(".enc")) rmSync(p);
  }
}

/** Entschlüsselt die geschützten Dateien (LinkedIn-Anmeldungen) im Zwischenordner. */
function unlockFiles(key: Buffer, dir: string): void {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) unlockFiles(key, p);
    else if (e.name === SESSION_FILE + ".enc") {
      writeFileSync(path.join(dir, SESSION_FILE), decrypt(key, readFileSync(p)));
      rmSync(p);
    }
  }
}

/** Wiederherstellungs-Schlüssel dieses Laptops (für den Umzug auf einen neuen Rechner). */
export function recoveryKey(): string {
  setSetting("backupKeyShown", true);
  return formatKey(ensureKey());
}

const DAY = 24 * 3600_000;
export function startBackup(): void {
  const tick = () => {
    const s = backupSettings();
    if (!s.enabled) return;
    const last = state().lastOk ? Date.parse(state().lastOk!) : 0;
    if (Date.now() - last < DAY) return;
    runBackup().catch((e) => console.error("[Sicherung]", (e as Error).message));
  };
  setTimeout(tick, 2 * 60_000).unref();
  setInterval(tick, 30 * 60_000).unref();
}
