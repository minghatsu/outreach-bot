/**
 * Bibliothek eigener Nachrichtenvorlagen: speichern, umbenennen, löschen und in Kampagnen-Editor, Inbox und Mail einfügen.
 * Platzhalter wie {{Vorname}} und {Hallo|Hi} gelten wie in src/templates.ts. Je LinkedIn-Konto getrennt.
 * Rechte: lesen dürfen alle, schreiben Mitarbeiter und höher (Leser nicht), siehe src/team.ts.
 */
import express from "express";
import { db, getSetting, setSetting } from "./db.ts";
import { MAIN_ACCOUNT, currentAccountId } from "./scope.ts";
import { render } from "./templates.ts";
import type { Contact } from "./types.ts";
import { klartext } from "./texte.ts";

export const MAX_TEMPLATE = 8000;
const MAX_TEMPLATES = 200;

export interface Template { id: number; name: string; subject: string; body: string; created_at: string; updated_at: string }

const idOf = (v: unknown): number => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new Error("Diese Vorlage gibt es nicht. Bitte lade die Seite neu.");
  return n;
};

export function listTemplates(): Template[] {
  return db.prepare(
    "SELECT id, name, subject, body, created_at, updated_at FROM message_templates WHERE account_id = ? ORDER BY name COLLATE NOCASE, id")
    .all(currentAccountId()) as unknown as Template[];
}
export function getTemplate(id: number): Template | undefined {
  return db.prepare("SELECT id, name, subject, body, created_at, updated_at FROM message_templates WHERE id = ? AND account_id = ?")
    .get(id, currentAccountId()) as unknown as Template | undefined;
}

function cleanName(v: unknown): string {
  const name = typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "";
  if (!name) throw new Error("Bitte gib der Vorlage einen Namen.");
  if (name.length > 80) throw new Error("Der Name ist zu lang. Bitte kürze ihn auf höchstens 80 Zeichen.");
  return name;
}
function cleanSubject(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (s.length > 200) throw new Error("Der Betreff ist zu lang. Bitte kürze ihn auf höchstens 200 Zeichen.");
  return s;
}
function cleanText(v: unknown): string {
  const t = typeof v === "string" ? v.trim() : "";
  if (!t) throw new Error("Bitte schreibe einen Text für die Vorlage.");
  if (t.length > MAX_TEMPLATE) throw new Error(`Der Text ist zu lang. Bitte kürze ihn auf höchstens ${MAX_TEMPLATE} Zeichen.`);
  return t;
}
function nameTaken(name: string, exceptId = 0): boolean {
  return !!db.prepare("SELECT 1 FROM message_templates WHERE account_id = ? AND lower(name) = lower(?) AND id != ?").get(currentAccountId(), name, exceptId);
}

/** Vorlage mit den Angaben einer Person füllen. Fehlt der Vorname, hilft der Name aus der Unterhaltung. */
export function renderTemplate(t: Pick<Template, "subject" | "body">, who: { first_name?: string; last_name?: string; company?: string; position?: string; fullName?: string }): { subject: string; text: string } {
  let first = (who.first_name ?? "").trim(), last = (who.last_name ?? "").trim();
  if (!first && !last && who.fullName) {
    const parts = who.fullName.trim().split(/\s+/);
    first = parts[0] ?? "";
    last = parts.slice(1).join(" ");
  }
  const c = { first_name: first, last_name: last, company: who.company ?? "", position: who.position ?? "" } as Contact;
  return { subject: render(t.subject, c), text: render(t.body, c) };
}

export const libraryRouter = express.Router();
const wrap = (fn: (req: express.Request) => unknown) => (req: express.Request, res: express.Response) => {
  try { res.json(fn(req) ?? { ok: true }); } catch (e) { res.status(400).json({ error: klartext(e) }); }
};

/** Zu lange Angaben aus dem Mailprogramm kürzen statt verwerfen. */
const clamp = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

/**
 * Einmalig: die Vorlagen aus dem Mailprogramm (Einstellung mailTemplates) kommen in die Bibliothek des Hauptkontos,
 * damit nach dem Umstieg nichts fehlt. Danach ist die Bibliothek die einzige Quelle (auch für das Mailprogramm).
 */
export function importMailTemplatesOnce(): void {
  if (currentAccountId() !== MAIN_ACCOUNT || getSetting("templatesImported", false)) return;
  const old = getSetting<{ name?: string; subject?: string; text?: string }[]>("mailTemplates", []);
  for (const t of Array.isArray(old) ? old : []) {
    const name = clamp(t?.name, 80).replace(/\s+/g, " "), body = clamp(t?.text, MAX_TEMPLATE);
    if (!name || !body || nameTaken(name)) continue;
    db.prepare("INSERT INTO message_templates (account_id, name, subject, body) VALUES (?, ?, ?, ?)").run(MAIN_ACCOUNT, name, clamp(t?.subject, 200), body);
  }
  setSetting("templatesImported", true);
}

/** Das Mailprogramm liest und schreibt seine Vorlagen (Name, Betreff, Text) über dieselbe Bibliothek. */
export function mailTemplates(): { name: string; subject: string; text: string }[] {
  importMailTemplatesOnce();
  return listTemplates().map((t) => ({ name: t.name, subject: t.subject, text: t.body }));
}
export function saveMailTemplates(list: unknown[]): void {
  importMailTemplatesOnce();
  const seen = new Set<string>(), rows: { name: string; subject: string; body: string }[] = [];
  for (const x of list.slice(0, MAX_TEMPLATES) as Record<string, unknown>[]) {
    const name = clamp(x?.name, 80).replace(/\s+/g, " "), body = clamp(x?.text, MAX_TEMPLATE);
    if (!name || !body || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    rows.push({ name, subject: clamp(x?.subject, 200), body });
  }
  db.exec("BEGIN");
  try {
    db.prepare("DELETE FROM message_templates WHERE account_id = ?").run(currentAccountId());
    for (const r of rows) db.prepare("INSERT INTO message_templates (account_id, name, subject, body) VALUES (?, ?, ?, ?)").run(currentAccountId(), r.name, r.subject, r.body);
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
}

libraryRouter.get("/api/templates", wrap(() => { importMailTemplatesOnce(); return { templates: listTemplates() }; }));

libraryRouter.post("/api/templates", wrap((req) => {
  const name = cleanName(req.body?.name), subject = cleanSubject(req.body?.subject), body = cleanText(req.body?.body);
  if (listTemplates().length >= MAX_TEMPLATES) throw new Error(`Es gibt schon ${MAX_TEMPLATES} Vorlagen. Bitte lösche eine alte, bevor du eine neue anlegst.`);
  if (nameTaken(name)) throw new Error("Eine Vorlage mit diesem Namen gibt es schon. Bitte wähle einen anderen Namen.");
  const id = Number(db.prepare("INSERT INTO message_templates (account_id, name, subject, body) VALUES (?, ?, ?, ?)").run(currentAccountId(), name, subject, body).lastInsertRowid);
  return { template: getTemplate(id) };
}));

libraryRouter.patch("/api/templates/:id", wrap((req) => {
  const id = idOf(req.params.id);
  const cur = getTemplate(id);
  if (!cur) throw new Error("Diese Vorlage gibt es nicht mehr. Bitte lade die Seite neu.");
  const b = (req.body ?? {}) as Record<string, unknown>;
  const name = "name" in b ? cleanName(b.name) : cur.name;
  const subject = "subject" in b ? cleanSubject(b.subject) : cur.subject;
  const body = "body" in b ? cleanText(b.body) : cur.body;
  if (nameTaken(name, id)) throw new Error("Eine Vorlage mit diesem Namen gibt es schon. Bitte wähle einen anderen Namen.");
  db.prepare("UPDATE message_templates SET name = ?, subject = ?, body = ?, updated_at = datetime('now') WHERE id = ? AND account_id = ?").run(name, subject, body, id, currentAccountId());
  return { template: getTemplate(id) };
}));

libraryRouter.delete("/api/templates/:id", wrap((req) => {
  const id = idOf(req.params.id);
  if (!getTemplate(id)) throw new Error("Diese Vorlage gibt es nicht mehr. Bitte lade die Seite neu.");
  db.prepare("DELETE FROM message_templates WHERE id = ? AND account_id = ?").run(id, currentAccountId());
}));
