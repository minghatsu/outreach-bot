import { randomBytes } from "node:crypto";
import { db, getAccountSetting } from "../db.ts";
import { currentAccountId } from "../scope.ts";
import "../inbox/store.ts"; // legt die Tabelle inbox_conversations an (Prüfung der Unterhaltung je Konto)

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
// Mehrere LinkedIn-Konten: jeder Termin gehört zu einem Konto, bestehende zum Hauptkonto (Nr. 1)
try { db.exec("ALTER TABLE appointments ADD COLUMN account_id INTEGER NOT NULL DEFAULT 1"); } catch { /* Spalte gibt es schon */ }
db.exec("CREATE INDEX IF NOT EXISTS idx_appt_account ON appointments(account_id, starts_at)");

export type Status = "confirmed" | "request" | "done" | "cancelled";
export type Source = "manual" | "linkedin" | "email" | "website";
export interface Appointment {
  id: number; title: string; starts_at: string | null; duration_min: number;
  contact_id: number | null; contact_name: string; contact_email: string;
  place: string; link: string; note: string; status: Status; source: Source;
  conversation_id: number | null; remind_min: number; reminded: number; created_at: string; account_id: number;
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
  const own = getAccountSetting("calendarMeetingLink", "");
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
    if (i.starts_at !== null && !SQL_TIME.test(i.starts_at)) throw new Error("Die Uhrzeit passt nicht. Bitte wähle sie noch einmal.");
    o.starts_at = i.starts_at;
  }
  if (i.duration_min !== undefined) o.duration_min = Math.min(Math.max(Math.round(Number(i.duration_min)) || 30, 5), 1440);
  if (i.remind_min !== undefined) o.remind_min = Math.min(Math.max(Math.round(Number(i.remind_min)) || 0, 0), 10080);
  if (i.contact_id !== undefined) o.contact_id = i.contact_id ? Number(i.contact_id) || null : null;
  if (i.conversation_id !== undefined) o.conversation_id = i.conversation_id ? Number(i.conversation_id) || null : null;
  if (i.status !== undefined) {
    if (!STATUS.includes(i.status)) throw new Error("Diesen Status gibt es nicht. Bitte wähle einen aus der Liste.");
    o.status = i.status;
  }
  if (i.source !== undefined) {
    if (!SOURCE.includes(i.source)) throw new Error("Diese Herkunft gibt es nicht. Bitte wähle eine aus der Liste.");
    o.source = i.source;
  }
  if (o.link && !validLink(o.link)) throw new Error("Der Link muss mit https:// beginnen. Bitte kopiere ihn noch einmal.");
  if (!partial) {
    if (!o.title) throw new Error("Bitte gib dem Termin einen Titel.");
    if (!o.starts_at && (o.status ?? "confirmed") === "confirmed") throw new Error("Bitte wähle Datum und Uhrzeit.");
  }
  return o;
}

const SEL = `SELECT a.*, trim(c.first_name || ' ' || c.last_name) AS linked_name FROM appointments a LEFT JOIN contacts c ON c.id = a.contact_id`;

/** Termin des aktuellen Kontos; Termine anderer Konten gelten als nicht vorhanden. */
export const get = (id: number) => db.prepare(`${SEL} WHERE a.id = ? AND a.account_id = ?`).get(id, currentAccountId()) as Appointment | undefined;

/** Kontakt und Unterhaltung dürfen nur aus dem eigenen Konto verknüpft werden. */
function ownLinks(o: Input): void {
  const acc = currentAccountId();
  if (o.contact_id && !db.prepare("SELECT 1 FROM contacts WHERE id = ? AND account_id = ?").get(o.contact_id, acc)) o.contact_id = null;
  if (o.conversation_id && !db.prepare("SELECT 1 FROM inbox_conversations WHERE id = ? AND account_id = ?").get(o.conversation_id, acc)) o.conversation_id = null;
}

export function create(i: Input): Appointment {
  const o = clean(i);
  ownLinks(o);
  let contactName = o.contact_name ?? "";
  if (o.contact_id && !contactName) {
    const c = db.prepare("SELECT first_name, last_name FROM contacts WHERE id = ?").get(o.contact_id) as { first_name: string; last_name: string } | undefined;
    if (!c) o.contact_id = null;
    else contactName = `${c.first_name} ${c.last_name}`.trim();
  }
  const r = db.prepare(
    `INSERT INTO appointments (title, starts_at, duration_min, contact_id, contact_name, contact_email, place, link, note, status, source, conversation_id, remind_min, account_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(o.title!, o.starts_at ?? null, o.duration_min ?? 30, o.contact_id ?? null, contactName, o.contact_email ?? "", o.place ?? "", o.link ?? ((o.status ?? "confirmed") === "confirmed" ? newVideoLink() : ""), o.note ?? "",
    o.status ?? "confirmed", o.source ?? "manual", o.conversation_id ?? null, o.remind_min ?? 30, currentAccountId());
  return get(Number(r.lastInsertRowid))!;
}

export function update(id: number, i: Input): Appointment {
  const cur = get(id);
  if (!cur) throw new Error("Diesen Termin gibt es nicht mehr. Bitte lade die Seite neu.");
  const o = clean(i, true);
  ownLinks(o);
  const next = { ...cur, ...o };
  if (next.status === "confirmed" && !next.starts_at) throw new Error("Bitte wähle Datum und Uhrzeit.");
  if (!next.title) throw new Error("Bitte gib dem Termin einen Titel.");
  if (next.status === "confirmed" && !next.link && !("link" in o)) o.link = newVideoLink();
  const keys = Object.keys(o) as (keyof Input)[];
  if (!keys.length) return cur;
  // Zeit oder Erinnerung geändert: Erinnerung gilt wieder als offen
  const resetRemind = "starts_at" in o || "remind_min" in o || (o.status === "confirmed" && cur.status !== "confirmed");
  db.prepare(`UPDATE appointments SET ${keys.map((k) => `${k} = ?`).join(", ")}${resetRemind ? ", reminded = 0" : ""} WHERE id = ? AND account_id = ?`)
    .run(...keys.map((k) => o[k] as string | number | null), id, currentAccountId());
  return get(id)!;
}

export const remove = (id: number) => void db.prepare("DELETE FROM appointments WHERE id = ? AND account_id = ?").run(id, currentAccountId());

/** Termine im Zeitraum (UTC-Zeiten) plus alle offenen Anfragen ohne Zeit. */
export function list(from: string, to: string): Appointment[] {
  return db.prepare(`${SEL} WHERE a.account_id = ? AND ((a.starts_at >= ? AND a.starts_at < ?) OR (a.starts_at IS NULL AND a.status = 'request')) ORDER BY a.starts_at`)
    .all(currentAccountId(), from, to) as unknown as Appointment[];
}

export function upcoming(limit = 10): Appointment[] {
  return db.prepare(`${SEL} WHERE a.account_id = ? AND a.status = 'confirmed' AND a.starts_at >= datetime('now', '-1 hour') ORDER BY a.starts_at LIMIT ?`)
    .all(currentAccountId(), limit) as unknown as Appointment[];
}

export const openRequests = () => (db.prepare("SELECT COUNT(*) AS n FROM appointments WHERE status = 'request' AND account_id = ?").get(currentAccountId()) as { n: number }).n;

/** Bestätigte Termine, deren Erinnerung jetzt fällig ist (bewusst aus allen Konten: die Erinnerung geht an dich, egal welches Konto). */
export function dueReminders(): Appointment[] {
  return db.prepare(
    `${SEL} WHERE a.status = 'confirmed' AND a.reminded = 0 AND a.remind_min > 0 AND a.starts_at > datetime('now', '-30 minutes')
     AND datetime(a.starts_at, '-' || a.remind_min || ' minutes') <= datetime('now')`,
  ).all() as unknown as Appointment[];
}
/** Gilt für jeden Termin (auch anderer Konten), weil dueReminders alle Konten umfasst. */
export const markReminded = (id: number) => void db.prepare("UPDATE appointments SET reminded = 1 WHERE id = ?").run(id);
