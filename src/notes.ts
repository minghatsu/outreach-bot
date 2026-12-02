/**
 * Notizen je Kontakt: anlegen, bearbeiten, löschen, durchsuchen.
 * Gehören immer zum gewählten LinkedIn-Konto (wie der Kontakt); fremde Kontakte und Notizen gelten als nicht vorhanden.
 * Rechte: lesen dürfen alle, schreiben Mitarbeiter und höher (Leser nicht), siehe src/team.ts.
 */
import express from "express";
import { db } from "./db.ts";
import { currentAccountId } from "./scope.ts";
import { klartext } from "./texte.ts";

export const MAX_NOTE = 5000;
const MAX_PER_CONTACT = 200;

export interface Note { id: number; contact_id: number; body: string; author: string; edited: number; created_at: string; updated_at: string }

const idOf = (v: unknown, what: string): number => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new Error(`Das passt nicht: ${what}. Bitte lade die Seite neu.`);
  return n;
};

/** Kontakt des gewählten Kontos prüfen. */
function ownContact(idParam: unknown): number {
  const id = idOf(idParam, "Kontaktnummer");
  if (!db.prepare("SELECT 1 FROM contacts WHERE id = ? AND account_id = ?").get(id, currentAccountId())) throw new Error("Diesen Kontakt gibt es nicht mehr. Bitte lade die Seite neu.");
  return id;
}

function cleanBody(v: unknown): string {
  const body = typeof v === "string" ? v.trim() : "";
  if (!body) throw new Error("Bitte schreibe zuerst eine Notiz.");
  if (body.length > MAX_NOTE) throw new Error(`Die Notiz ist zu lang. Bitte kürze sie auf höchstens ${MAX_NOTE} Zeichen.`);
  return body;
}

export function notesOf(contactId: number): Note[] {
  return db.prepare(
    `SELECT id, contact_id, body, author, edited, created_at, updated_at FROM contact_notes
     WHERE contact_id = ? AND account_id = ? ORDER BY created_at DESC, id DESC`).all(contactId, currentAccountId()) as unknown as Note[];
}

/** Ein Eintrag im Verlauf eines Kontakts: Aktion oder Notiz. */
export interface HistoryItem { id: number | string; type: string; ok: number; detail: string | null; at: string; campaign_name: string | null }

/** Neueste zuerst. */
export const byNewest = (a: { at: string }, b: { at: string }) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0);

/** Notizen als Einträge im Verlauf eines Kontakts (gleiche Form wie die Aktionen). */
export function noteHistory(contactId: number, limit = 50): HistoryItem[] {
  return (db.prepare(
    `SELECT id, body, created_at FROM contact_notes WHERE contact_id = ? AND account_id = ?
     ORDER BY created_at DESC, id DESC LIMIT ?`).all(contactId, currentAccountId(), limit) as { id: number; body: string; created_at: string }[])
    .map((n) => ({ id: `n${n.id}`, type: "note", ok: 1, detail: n.body.length > 200 ? `${n.body.slice(0, 199)}…` : n.body, at: n.created_at, campaign_name: null }));
}

/**
 * Kontakte des Kontos, deren Notizen den Suchtext enthalten, mit einem Ausschnitt (je Kontakt ein Treffer, neueste Notiz zuerst).
 * Gesucht wird in JavaScript: das lower() von SQLite kennt keine Umlaute („Über“ würde nie zu „über“ passen).
 */
export function searchNotes(q: string): { contact_id: number; snippet: string }[] {
  const needle = q.trim().toLowerCase().slice(0, 100);
  if (needle.length < 2) return [];
  const rows = db.prepare("SELECT contact_id, body FROM contact_notes WHERE account_id = ? ORDER BY updated_at DESC, id DESC").all(currentAccountId()) as { contact_id: number; body: string }[];
  const seen = new Map<number, string>();
  for (const r of rows) {
    if (seen.has(r.contact_id)) continue;
    const at0 = r.body.toLowerCase().indexOf(needle);
    if (at0 < 0) continue;
    const at = Math.max(0, at0 - 30);
    seen.set(r.contact_id, `${at > 0 ? "…" : ""}${r.body.slice(at, at + 120).replace(/\s+/g, " ")}${r.body.length > at + 120 ? "…" : ""}`);
    if (seen.size >= 500) break;
  }
  return [...seen].map(([contact_id, snippet]) => ({ contact_id, snippet }));
}

export const notesRouter = express.Router();
const wrap = (fn: (req: express.Request, res: express.Response) => unknown) => (req: express.Request, res: express.Response) => {
  try { res.json(fn(req, res) ?? { ok: true }); } catch (e) { res.status(400).json({ error: klartext(e) }); }
};
const authorOf = (res: express.Response): string => String((res.locals.who as { name?: string } | undefined)?.name ?? "").slice(0, 60);

notesRouter.get("/api/notes/search", wrap((req) => ({ items: searchNotes(typeof req.query.q === "string" ? req.query.q : "") })));

notesRouter.get("/api/contacts/:id/notes", wrap((req) => ({ notes: notesOf(ownContact(req.params.id)) })));

notesRouter.post("/api/contacts/:id/notes", wrap((req, res) => {
  const contactId = ownContact(req.params.id);
  const body = cleanBody(req.body?.body);
  const n = db.prepare("SELECT COUNT(*) AS n FROM contact_notes WHERE contact_id = ? AND account_id = ?").get(contactId, currentAccountId()) as { n: number };
  if (n.n >= MAX_PER_CONTACT) throw new Error(`Dieser Kontakt hat schon ${MAX_PER_CONTACT} Notizen. Bitte lösche eine alte, bevor du eine neue schreibst.`);
  const id = Number(db.prepare("INSERT INTO contact_notes (account_id, contact_id, body, author) VALUES (?, ?, ?, ?)")
    .run(currentAccountId(), contactId, body, authorOf(res)).lastInsertRowid);
  return { note: db.prepare("SELECT id, contact_id, body, author, edited, created_at, updated_at FROM contact_notes WHERE id = ?").get(id) };
}));

/** Notiz des Kontakts im gewählten Konto, sonst „nicht gefunden“. */
function ownNote(req: express.Request): { contactId: number; id: number } {
  const contactId = ownContact(req.params.id);
  const id = idOf(req.params.nid, "Notiznummer");
  if (!db.prepare("SELECT 1 FROM contact_notes WHERE id = ? AND contact_id = ? AND account_id = ?").get(id, contactId, currentAccountId())) throw new Error("Diese Notiz gibt es nicht mehr. Bitte lade die Seite neu.");
  return { contactId, id };
}

notesRouter.patch("/api/contacts/:id/notes/:nid", wrap((req) => {
  const { id } = ownNote(req);
  const body = cleanBody(req.body?.body);
  db.prepare("UPDATE contact_notes SET body = ?, edited = 1, updated_at = datetime('now') WHERE id = ? AND account_id = ?").run(body, id, currentAccountId());
  return { note: db.prepare("SELECT id, contact_id, body, author, edited, created_at, updated_at FROM contact_notes WHERE id = ?").get(id) };
}));

notesRouter.delete("/api/contacts/:id/notes/:nid", wrap((req) => {
  const { id } = ownNote(req);
  db.prepare("DELETE FROM contact_notes WHERE id = ? AND account_id = ?").run(id, currentAccountId());
}));
