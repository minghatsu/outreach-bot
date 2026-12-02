/**
 * Aktivitätsprotokoll: wer hat wann was getan. Enthält bewusst keine Namen oder Inhalte von Kontakten,
 * nur Nummern und Zählungen, damit das Protokoll selbst kein Datenschutzproblem wird.
 * Löschungen (kind = 'erase') bleiben als Nachweis erhalten, alles andere wird nach 12 Monaten entfernt.
 */
import { db } from "./db.ts";

db.exec(`
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  who TEXT NOT NULL,
  kind TEXT NOT NULL,  -- erase | export | team | login | data | privacy | care
  text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_kind ON audit_log(kind, id);
`);

export type AuditKind = "erase" | "export" | "team" | "login" | "data" | "privacy" | "care";
export interface AuditRow { id: number; at: string; who: string; kind: AuditKind; text: string }

export function audit(who: string, kind: AuditKind, text: string): void {
  try { db.prepare("INSERT INTO audit_log (who, kind, text) VALUES (?, ?, ?)").run(who.slice(0, 60), kind, text.slice(0, 200)); }
  catch (e) { console.error("[Protokoll]", (e as Error).message); } // ein Protokollfehler darf nie die Aktion selbst stoppen
}

export function listAudit(opts: { kind?: string; who?: string; limit?: number; noLogins?: boolean } = {}): AuditRow[] {
  const where: string[] = [], args: (string | number)[] = [];
  if (opts.noLogins) where.push("kind != 'login'");
  if (opts.kind) { where.push("kind = ?"); args.push(opts.kind); }
  if (opts.who) { where.push("who = ?"); args.push(opts.who); }
  const limit = Math.min(Math.max(Math.floor(opts.limit ?? 100), 1), 500);
  return db.prepare(`SELECT * FROM audit_log ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id DESC LIMIT ?`)
    .all(...args, limit) as unknown as AuditRow[];
}

export function auditWho(): string[] {
  return (db.prepare("SELECT DISTINCT who FROM audit_log ORDER BY who").all() as { who: string }[]).map((r) => r.who);
}

export function pruneAudit(): void {
  db.prepare("DELETE FROM audit_log WHERE kind != 'erase' AND at < datetime('now', '-12 months')").run();
}

/** Kurztext für Änderungen, die über die allgemeinen Routen laufen (nur die wichtigen). */
const LABELS: { method: string; re: RegExp; kind: AuditKind; text: (m: RegExpMatchArray) => string }[] = [
  { method: "DELETE", re: /^\/api\/contacts\/(\d+)$/, kind: "erase", text: (m) => `Kontakt ${m[1]} mit allen Daten gelöscht` },
  { method: "GET", re: /^\/api\/contacts\/(\d+)\/export$/, kind: "export", text: (m) => `Daten zu Kontakt ${m[1]} exportiert` },
  { method: "POST", re: /^\/api\/contacts\/import$/, kind: "data", text: () => "Kontakte importiert" },
  { method: "POST", re: /^\/api\/campaigns$/, kind: "data", text: () => "Kampagne angelegt" },
  { method: "POST", re: /^\/api\/campaigns\/(\d+)\/active$/, kind: "data", text: (m) => `Kampagne ${m[1]} an- oder ausgeschaltet` },
  { method: "POST", re: /^\/api\/pause$/, kind: "data", text: () => "Versand pausiert" },
  { method: "POST", re: /^\/api\/resume$/, kind: "data", text: () => "Versand fortgesetzt" },
  { method: "POST", re: /^\/api\/keys$/, kind: "team", text: () => "Zugänge (Schlüssel) geändert" },
  { method: "POST", re: /^\/api\/backup\/(run|restore)$/, kind: "team", text: (m) => (m[1] === "run" ? "Datensicherung gestartet" : "Wiederherstellung aus Sicherung vorbereitet") },
];

/** Gibt den Protokolltext zurück, wenn diese Anfrage protokolliert werden soll. */
export function auditLabel(method: string, canonicalPath: string): { kind: AuditKind; text: string } | null {
  for (const l of LABELS) {
    const m = l.method === method ? canonicalPath.match(l.re) : null;
    if (m) return { kind: l.kind, text: l.text(m) };
  }
  return null;
}
