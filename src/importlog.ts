import { db } from "./db.ts";
import { eraseContact } from "./privacy.ts";

/** Merkt sich, welche Kontakte ein Import neu angelegt hat, damit der letzte Import rückgängig gemacht werden kann. */
db.exec(`
CREATE TABLE IF NOT EXISTS import_batches (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL DEFAULT 1,
  filename TEXT NOT NULL DEFAULT '',
  created INTEGER NOT NULL DEFAULT 0,
  updated INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  undone_at TEXT,
  source TEXT NOT NULL DEFAULT 'csv'
);
CREATE TABLE IF NOT EXISTS import_batch_contacts (
  batch_id INTEGER NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
  contact_id INTEGER NOT NULL,
  PRIMARY KEY (batch_id, contact_id)
);
`);

try { db.exec("ALTER TABLE import_batches ADD COLUMN source TEXT NOT NULL DEFAULT 'csv'"); } catch { /* Spalte gibt es schon */ }

export interface Problem { row: number; reason: string; skipped: boolean }

export function recordBatch(accountId: number, filename: string, createdIds: number[], counts: { updated: number; skipped: number; source?: "csv" | "waalaxy" }): number {
  if (!createdIds.length) return 0; // ein Import ohne neue Kontakte lässt nichts rückgängig zu und verdrängt nicht den früheren
  db.exec("BEGIN");
  try {
    const { lastInsertRowid } = db.prepare("INSERT INTO import_batches (account_id, filename, created, updated, skipped, source) VALUES (?, ?, ?, ?, ?, ?)")
      .run(accountId, filename.slice(0, 200), createdIds.length, counts.updated, counts.skipped, counts.source ?? "csv");
    const add = db.prepare("INSERT OR IGNORE INTO import_batch_contacts (batch_id, contact_id) VALUES (?, ?)");
    for (const id of createdIds) add.run(Number(lastInsertRowid), id);
    // Nur die letzten 20 Importe merken
    db.prepare("DELETE FROM import_batches WHERE account_id = ? AND id NOT IN (SELECT id FROM import_batches WHERE account_id = ? ORDER BY id DESC LIMIT 20)").run(accountId, accountId);
    db.exec("COMMIT");
    return Number(lastInsertRowid);
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

/** Der letzte Import, der etwas Neues angelegt hat und noch nicht rückgängig gemacht wurde. */
export function lastBatch(accountId: number) {
  const b = db.prepare("SELECT id, filename, created, updated, skipped, created_at AS at, undone_at, source FROM import_batches WHERE account_id = ? AND undone_at IS NULL AND created > 0 ORDER BY id DESC LIMIT 1")
    .get(accountId) as { id: number; filename: string; created: number; updated: number; skipped: number; at: string; undone_at: string | null; source: string } | undefined;
  return b ?? null;
}

/**
 * Entfernt genau die Kontakte, die der letzte Import neu angelegt hat.
 * Wer inzwischen schon etwas erlebt hat (Kampagne, Aktion, Unterhaltung, Termin …), bleibt erhalten.
 * Kontakte, die der Import nur ergänzt hat, werden nicht angefasst.
 */
export function undoLastImport(accountId: number, batchId: unknown): { removed: number; kept: number } {
  const b = lastBatch(accountId);
  if (!Number.isInteger(batchId)) throw new Error("Welcher Import zurückgenommen werden soll, fehlt");
  if (!b || b.id !== batchId) throw new Error("Dieser Import ist nicht mehr der letzte und lässt sich nicht mehr rückgängig machen");
  // Nur Kontakte, die zum Zeitpunkt des Imports entstanden (eine später vergebene, gleiche Nummer gehört nicht dazu)
  const ids = (db.prepare(`SELECT c.contact_id FROM import_batch_contacts c JOIN contacts k ON k.id = c.contact_id
    WHERE c.batch_id = ? AND k.account_id = ? AND k.created_at <= ?`).all(b.id, accountId, b.at) as { contact_id: number }[]).map((r) => r.contact_id);
  // Wer inzwischen in einer Kampagne steckt, einen Termin, Notiz, Status oder Sperre hat oder angeschrieben wurde, bleibt
  const busy = db.prepare(`SELECT 1 FROM actions WHERE contact_id = @id
    UNION ALL SELECT 1 FROM inbox_conversations WHERE contact_id = @id
    UNION ALL SELECT 1 FROM enrollments WHERE contact_id = @id
    UNION ALL SELECT 1 FROM appointments WHERE contact_id = @id
    UNION ALL SELECT 1 FROM contact_notes WHERE contact_id = @id
    UNION ALL SELECT 1 FROM contacts WHERE id = @id AND (do_not_contact = 1 OR (@own = 0 AND (status != '' OR replied_at != ''))) LIMIT 1`);
  let removed = 0, kept = 0;
  for (const id of ids) {
    if (busy.get({ id, own: b.source === "waalaxy" ? 1 : 0 })) { kept++; continue; }
    if (eraseContact(id, accountId)) removed++;
  }
  db.prepare("UPDATE import_batches SET undone_at = datetime('now') WHERE id = ?").run(b.id);
  return { removed, kept };
}
