import { db, getSetting, setSetting } from "../db.ts";
import type { AiKind, AiSuggestion, Contact } from "../types.ts";
import { DEFAULT_PROFILE, type AiProfile, type Variant } from "./prompt.ts";

db.exec(`
CREATE TABLE IF NOT EXISTS ai_suggestions (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  chosen INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ai_suggestions_contact ON ai_suggestions(contact_id, kind);

-- Zusätzliche Infos zu einem Kontakt (z. B. Profiltext, letzter Beitrag), nur für die KI
CREATE TABLE IF NOT EXISTS ai_contact_context (
  contact_id INTEGER PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE,
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

export const AI_KINDS: AiKind[] = ["invite", "message", "followup", "email"];

export function isKind(k: unknown): k is AiKind {
  return AI_KINDS.includes(k as AiKind);
}

export function getProfile(): AiProfile {
  return { ...DEFAULT_PROFILE, ...getSetting<Partial<AiProfile>>("aiProfile", {}) };
}

export function saveProfile(p: Partial<AiProfile>): AiProfile {
  const cur = getProfile();
  const str = (v: unknown, fb: string) => (typeof v === "string" ? v.slice(0, 5000) : fb);
  const next: AiProfile = {
    aboutMe: str(p.aboutMe, cur.aboutMe),
    offer: str(p.offer, cur.offer),
    goal: str(p.goal, cur.goal),
    tone: str(p.tone, cur.tone),
    address: p.address ?? cur.address,
    language: str(p.language, cur.language) || "Deutsch",
    inviteMaxChars: p.inviteMaxChars ?? cur.inviteMaxChars,
    examples: str(p.examples, cur.examples),
    variants: p.variants ?? cur.variants,
  };
  next.address = next.address === "sie" ? "sie" : "du";
  next.inviteMaxChars = Math.min(300, Math.max(50, Number(next.inviteMaxChars) || 300));
  next.variants = Math.min(5, Math.max(1, Number(next.variants) || 3));
  setSetting("aiProfile", next);
  return next;
}

export function getContact(id: number): Contact {
  const c = db.prepare("SELECT * FROM contacts WHERE id = ?").get(id) as Contact | undefined;
  if (!c) throw new Error("Diesen Kontakt gibt es nicht mehr. Bitte lade die Seite neu.");
  return c;
}

export function getContext(contactId: number): string {
  const r = db.prepare("SELECT notes FROM ai_contact_context WHERE contact_id = ?").get(contactId) as
    | { notes: string } | undefined;
  return r?.notes ?? "";
}

export function setContext(contactId: number, notes: string): void {
  db.prepare(
    `INSERT INTO ai_contact_context (contact_id, notes) VALUES (?, ?)
     ON CONFLICT(contact_id) DO UPDATE SET notes = excluded.notes, updated_at = datetime('now')`,
  ).run(contactId, notes.slice(0, 5000));
}

/** Speichert Vorschläge und gibt ihre neuen IDs in der Reihenfolge der KI zurück. */
export function addSuggestions(contactId: number, kind: AiKind, variants: Variant[]): number[] {
  const ins = db.prepare("INSERT INTO ai_suggestions (contact_id, kind, subject, text) VALUES (?, ?, ?, ?)");
  return variants.map((v) => Number(ins.run(contactId, kind, v.subject, v.text).lastInsertRowid));
}

export function getSuggestion(id: number): AiSuggestion {
  const s = db.prepare("SELECT * FROM ai_suggestions WHERE id = ?").get(id) as AiSuggestion | undefined;
  if (!s) throw new Error("Diesen Vorschlag gibt es nicht mehr. Bitte lass die KI einen neuen schreiben.");
  return s;
}

export function listSuggestions(contactId: number): AiSuggestion[] {
  return db.prepare(
    "SELECT * FROM ai_suggestions WHERE contact_id = ? ORDER BY chosen DESC, id DESC",
  ).all(contactId) as unknown as AiSuggestion[];
}

/** Wählt einen Vorschlag aus; pro Kontakt und Art ist höchstens einer ausgewählt. */
export function chooseSuggestion(id: number): void {
  const s = getSuggestion(id);
  db.prepare("UPDATE ai_suggestions SET chosen = 0 WHERE contact_id = ? AND kind = ?").run(s.contact_id, s.kind);
  db.prepare("UPDATE ai_suggestions SET chosen = 1 WHERE id = ?").run(id);
}

export function updateSuggestion(id: number, subject: string, text: string): void {
  db.prepare("UPDATE ai_suggestions SET subject = ?, text = ? WHERE id = ?").run(subject, text, id);
}

export function deleteSuggestion(id: number): void {
  db.prepare("DELETE FROM ai_suggestions WHERE id = ?").run(id);
}

/**
 * Ausgewählter Text für einen Kontakt, oder null.
 * Schnittstelle für den Planer: Er kann damit statt der Kampagnenvorlage den KI-Text senden.
 */
export function getChosen(contactId: number, kind: AiKind): { subject: string; text: string } | null {
  const r = db.prepare(
    "SELECT subject, text FROM ai_suggestions WHERE contact_id = ? AND kind = ? AND chosen = 1 LIMIT 1",
  ).get(contactId, kind) as { subject: string; text: string } | undefined;
  return r ?? null;
}

/** Kontakte mit Anzahl Vorschläge und ausgewählten Arten, für die Übersicht. */
export function contactOverview(): unknown[] {
  return db.prepare(
    `SELECT c.id, c.first_name, c.last_name, c.company, c.position,
            COALESCE(x.notes, '') AS notes,
            (SELECT COUNT(*) FROM ai_suggestions s WHERE s.contact_id = c.id) AS suggestions,
            (SELECT GROUP_CONCAT(kind) FROM ai_suggestions s WHERE s.contact_id = c.id AND s.chosen = 1) AS chosen_kinds
     FROM contacts c LEFT JOIN ai_contact_context x ON x.contact_id = c.id
     ORDER BY c.id DESC`,
  ).all();
}

/** Kontakte, für die es zu dieser Art noch keinen Vorschlag gibt. */
export function contactsWithout(kind: AiKind): number[] {
  return (db.prepare(
    `SELECT id FROM contacts WHERE id NOT IN (SELECT contact_id FROM ai_suggestions WHERE kind = ?) ORDER BY id`,
  ).all(kind) as { id: number }[]).map((r) => r.id);
}
