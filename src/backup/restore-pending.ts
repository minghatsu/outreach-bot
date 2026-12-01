// Läuft beim Start, BEVOR die Datenbank geöffnet wird: spielt eine vorbereitete Wiederherstellung ein.
// Bewusst ohne Abhängigkeit zu db.ts (db.ts ruft das hier selbst auf).
import { cpSync, existsSync, readdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";

export const PENDING = "wiederherstellen-vorbereitet";
// Alles, was mit gesichert wird, außer der Datenbank selbst
export const EXTRA_DIRS = ["Eigene Designs", "mail-outbox"];

export function applyPendingRestore(dataDir: string): boolean {
  const dir = path.join(dataDir, PENDING);
  const db = path.join(dir, "outreach.db");
  if (!existsSync(db)) return false;
  try {
    for (const f of ["outreach.db-wal", "outreach.db-shm"]) rmSync(path.join(dataDir, f), { force: true });
    renameSync(db, path.join(dataDir, "outreach.db"));
    const files = path.join(dir, "dateien");
    if (existsSync(files)) {
      for (const name of readdirSync(files)) {
        const to = path.join(dataDir, name);
        if (EXTRA_DIRS.includes(name)) rmSync(to, { recursive: true, force: true });
        cpSync(path.join(files, name), to, { recursive: true });
      }
    }
    rmSync(dir, { recursive: true, force: true });
    console.log("[Sicherung] Wiederherstellung eingespielt");
    return true;
  } catch (e) {
    console.error("[Sicherung] Wiederherstellung fehlgeschlagen:", (e as Error).message);
    // nicht endlos wiederholen
    try { renameSync(dir, `${dir}-fehler-${Date.now()}`); } catch { /* egal */ }
    return false;
  }
}
