import { randomBytes } from "node:crypto";
import { db, getSetting } from "../db.ts";

db.exec(`
CREATE TABLE IF NOT EXISTS appointments (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  starts_at TEXT,                 -- UTC "YYYY-MM-DD HH:MM:SS"; leer bei einer Anfrage ohne Zeit
  duration_min INTEGER NOT NULL DEFAULT 30,
  contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
  contact_name TEXT NOT NULL DEFAULT '',
  contact_email TEXT NOT NULL DEFAULT '',
  place TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',   -- Videocall (Jitsi), wird automatisch erzeugt
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'confirmed', -- confirmed | request | done | cancelled
  source TEXT NOT NULL DEFAULT 'manual',    -- manual | linkedin | email | website
  conversation_id INTEGER,
  remind_min INTEGER NOT NULL DEFAULT 30,
  reminded INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_appt_start ON appointments(starts_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_appt_conv ON appointments(conversation_id, starts_at) WHERE conversation_id IS NOT NULL AND starts_at IS NOT NULL;
`);

export type Status = "confirmed" | "request" | "done" | "cancelled";
export type Source = "manual" | "linkedin" | "email" | "website";
export interface Appointment {
  id: number; title: string; starts_at: string | null; duration_min: number;
  contact_id: number | null; contact_name: string; contact_email: string;
  place: string; link: string; note: string; status: Status; source: Source;
  conversation_id: number | null; remind_min: number; reminded: number; created_at: string;
  linked_name?: string | null;
}

export interface Input {
  title?: string; starts_at?: string | null; duration_min?: number; contact_id?: number | null;
  contact_name?: string; contact_email?: string; place?: string; link?: string; note?: string;
  status?: Status; source?: Source; conversation_id?: number | null; remind_min?: number;
}

/** Neuer, nicht erratbarer Raum auf dem freien Jitsi-Dienst: kein Konto, kein Google nötig. */
export const validLink = (l: string) => /^https:\/\/[^\s]+$/.test(l);
/** Eigener fester Meeting-Link aus den Einstellungen (z. B. Google Meet); sonst ein neuer Jitsi-Raum. */
export const newVideoLink = () => {
  const own = getSetting("calendarMeetingLink", "");
  return validLink(own) ? own : `https://meet.jit.si/Termin-${randomBytes(8).toString("hex")}`;
};

const STATUS: Status[] = ["confirmed", "request", "done", "cancelled"];
const SOURCE: Source[] = ["manual", "linkedin", "email", "website"];
const SQL_TIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

/** Prüft und bereinigt Eingaben; wirft bei Unsinn eine verständliche Meldung. */
export function clean(i: Input, partial = false): Input {
  const o: Input = {};
  const str = (k: "title" | "contact_name" | "contact_email" | "place" | "link" | "note", max: number) => {
    if (i[k] !== undefined) o[k] = String(i[k]).trim().slice(0, max);
  };
  str("title", 120); str("contact_name", 120); str("contact_email", 160); str("place", 200); str("link", 300); str("note", 2000);
  if (i.starts_at !== undefined) {
    if (i.starts_at !== null && !SQL_TIME.test(i.starts_at)) throw new Error("Ungültige Zeit");
    o.starts_at = i.starts_at;
  }
  if (i.duration_min !== undefined) o.duration_min = Math.min(Math.max(Math.round(Number(i.duration_min)) || 30, 5), 1440);
  if (i.remind_min !== undefined) o.remind_min = Math.min(Math.max(Math.round(Number(i.remind_min)) || 0, 0), 10080);
  if (i.contact_id !== undefined) o.contact_id = i.contact_id ? Number(i.contact_id) || null : null;
  if (i.conversation_id !== undefined) o.conversation_id = i.conversation_id ? Number(i.conversation_id) || null : null;
  if (i.status !== undefined) {
    if (!STATUS.includes(i.status)) throw new Error("Ungültiger Status");
    o.status = i.status;
  }
  if (i.source !== undefined) {
    if (!SOURCE.includes(i.source)) throw new Error("Ungültige Quelle");
    o.source = i.source;
  }
  if (o.link && !validLink(o.link)) throw new Error("Der Link muss mit https:// beginnen");
  if (!partial) {
    if (!o.title) throw new Error("Bitte einen Titel eintragen");
    if (!o.starts_at && (o.status ?? "confirmed") === "confirmed") throw new Error("Bitte Datum und Uhrzeit eintragen");
  }
  return o;
}

const SEL = `SELECT a.*, trim(c.first_name || ' ' || c.last_name) AS linked_name FROM appointments a LEFT JOIN contacts c ON c.id = a.contact_id`;

export const get = (id: number) => db.prepare(`${SEL} WHERE a.id = ?`).get(id) as Appointment | undefined;

export function create(i: Input): Appointment {
  const o = clean(i);
  let contactName = o.contact_name ?? "";
  if (o.contact_id && !contactName) {
    const c = db.prepare("SELECT first_name, last_name FROM contacts WHERE id = ?").get(o.contact_id) as { first_name: string; last_name: string } | undefined;
    if (!c) o.contact_id = null;
    else contactName = `${c.first_name} ${c.last_name}`.trim();
  }
  const r = db.prepare(
    `INSERT INTO appointments (title, starts_at, duration_min, contact_id, contact_name, contact_email, place, link, note, status, source, conversation_id, remind_min)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(o.title!, o.starts_at ?? null, o.duration_min ?? 30, o.contact_id ?? null, contactName, o.contact_email ?? "", o.place ?? "", o.link ?? ((o.status ?? "confirmed") === "confirmed" ? newVideoLink() : ""), o.note ?? "",
    o.status ?? "confirmed", o.source ?? "manual", o.conversation_id ?? null, o.remind_min ?? 30);
  return get(Number(r.lastInsertRowid))!;
}

export function update(id: number, i: Input): Appointment {
  const cur = get(id);
  if (!cur) throw new Error("Termin nicht gefunden");
  const o = clean(i, true);
  const next = { ...cur, ...o };
  if (next.status === "confirmed" && !next.starts_at) throw new Error("Bitte Datum und Uhrzeit eintragen");
  if (!next.title) throw new Error("Bitte einen Titel eintragen");
  if (next.status === "confirmed" && !next.link && !("link" in o)) o.link = newVideoLink();
  const keys = Object.keys(o) as (keyof Input)[];
  if (!keys.length) return cur;
  // Zeit oder Erinnerung geändert: Erinnerung gilt wieder als offen
  const resetRemind = "starts_at" in o || "remind_min" in o || (o.status === "confirmed" && cur.status !== "confirmed");
  db.prepare(`UPDATE appointments SET ${keys.map((k) => `${k} = ?`).join(", ")}${resetRemind ? ", reminded = 0" : ""} WHERE id = ?`)
    .run(...keys.map((k) => o[k] as string | number | null), id);
  return get(id)!;
}

export const remove = (id: number) => void db.prepare("DELETE FROM appointments WHERE id = ?").run(id);

/** Termine im Zeitraum (UTC-Zeiten) plus alle offenen Anfragen ohne Zeit. */
export function list(from: string, to: string): Appointment[] {
  return db.prepare(`${SEL} WHERE (a.starts_at >= ? AND a.starts_at < ?) OR (a.starts_at IS NULL AND a.status = 'request') ORDER BY a.starts_at`)
    .all(from, to) as unknown as Appointment[];
}

export function upcoming(limit = 10): Appointment[] {
  return db.prepare(`${SEL} WHERE a.status = 'confirmed' AND a.starts_at >= datetime('now', '-1 hour') ORDER BY a.starts_at LIMIT ?`)
    .all(limit) as unknown as Appointment[];
}

export const openRequests = () => (db.prepare("SELECT COUNT(*) AS n FROM appointments WHERE status = 'request'").get() as { n: number }).n;

/** Bestätigte Termine, deren Erinnerung jetzt fällig ist. */
export function dueReminders(): Appointment[] {
  return db.prepare(
    `${SEL} WHERE a.status = 'confirmed' AND a.reminded = 0 AND a.remind_min > 0 AND a.starts_at > datetime('now', '-30 minutes')
     AND datetime(a.starts_at, '-' || a.remind_min || ' minutes') <= datetime('now')`,
  ).all() as unknown as Appointment[];
}
export const markReminded = (id: number) => void db.prepare("UPDATE appointments SET reminded = 1 WHERE id = ?").run(id);
