/**
 * Sperr- und Ausschlusslisten: Personen, Firmen, Domains und Stichwörter.
 * Wer hier trifft, bekommt weder LinkedIn-Nachrichten noch E-Mails, in keiner Kampagne und bei keinem Versand.
 * Dazu zählen auch Abmeldungen (Tabelle "unsubscribes") und "Nicht kontaktieren" an der Kontaktkarte.
 * Geprüft wird immer erst beim Senden, damit eine spätere Änderung der Liste sofort wirkt.
 */
import { db } from "../db.ts";
import { normalizeLinkedInUrl } from "../csv.ts";

export type Kind = "person" | "company" | "domain" | "keyword";
export const KINDS: Kind[] = ["person", "company", "domain", "keyword"];

db.exec(`
CREATE TABLE IF NOT EXISTS blocklist (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  value TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (kind, value)
);`);

const LEGAL = /(?<![\p{L}\p{N}])(gmbh|mbh|ag|ug|kg|ohg|se|ltd|limited|inc|llc|corp|co|kgaa|gbr|ev|e v|haftungsbeschränkt|haftungsbeschraenkt)(?![\p{L}\p{N}])/gu;

/** Firmennamen vergleichbar machen: ohne Rechtsform, Satzzeichen und Groß-/Kleinschreibung. */
export function normCompany(s: string): string {
  // Umlaute vereinheitlichen: „Müller“ und „Mueller“ sind dieselbe Firma
  return s.normalize("NFC").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/&/g, " und ").replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\bund\b/g, " ")
    .replace(LEGAL, " ").replace(/\s+/g, " ").trim();
}

export function normDomain(s: string): string {
  let d = s.trim().toLowerCase();
  if (d.includes("@")) d = d.slice(d.lastIndexOf("@") + 1);
  d = d.replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#:\s]/)[0] ?? "";
  d = d.replace(/\.$/, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) && d.length <= 253 ? d : "";
}

const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
const normName = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Wert je Art vereinheitlichen. Leer = ungültig. */
export function normalize(kind: Kind, raw: string): string {
  const v = raw.trim();
  if (!v || v.length > 200) return "";
  switch (kind) {
    case "person": {
      if (v.includes("@")) return EMAIL_RE.test(v) ? v.toLowerCase() : "";
      if (/linkedin\.com/i.test(v)) return normalizeLinkedInUrl(v);
      return /\s/.test(v) && v.length >= 5 ? normName(v) : ""; // Vor- und Nachname, ein einzelnes Wort wäre zu ungenau
    }
    case "company": return normCompany(v).length >= 2 ? normCompany(v) : "";
    case "domain": return normDomain(v);
    case "keyword": return v.length >= 3 ? v.toLowerCase().replace(/\s+/g, " ") : "";
  }
}

/** Für Listen ohne Spaltenangabe: aus dem Wert die Art erraten. */
export function guessKind(raw: string): Kind {
  const v = raw.trim();
  if (v.includes("@") && !/\s/.test(v)) return v.startsWith("@") ? "domain" : "person";
  if (/linkedin\.com/i.test(v)) return "person";
  if (!/\s/.test(v) && normDomain(v)) return "domain";
  return "company";
}

export interface Rule { id: number; kind: Kind; value: string; label: string; created_at: string }
export const rules = (): Rule[] => db.prepare("SELECT * FROM blocklist ORDER BY id DESC").all() as unknown as Rule[];

export function addRule(kind: Kind, raw: string): "added" | "exists" | "invalid" {
  const value = normalize(kind, raw);
  if (!value) return "invalid";
  const r = db.prepare("INSERT OR IGNORE INTO blocklist (kind, value, label) VALUES (?, ?, ?)").run(kind, value, raw.trim().slice(0, 200));
  return r.changes ? "added" : "exists";
}

export interface Person {
  first_name?: string | null; last_name?: string | null; company?: string | null; position?: string | null;
  headline?: string | null; tags?: string | null; email?: string | null; linkedin_url?: string | null; do_not_contact?: number | null;
}

/** Lädt alle Regeln einmal und liefert eine Prüffunktion: Grund als Text, oder null wenn frei. Für große Listen. */
export function matcher(): (c: Person) => string | null {
  const all = rules();
  const persons = new Set(all.filter((r) => r.kind === "person").map((r) => r.value));
  // Ältere Regeln wurden noch ohne Umlaut-Vereinheitlichung gespeichert: beim Prüfen gleich behandeln
  const companies = new Set(all.filter((r) => r.kind === "company").map((r) => normCompany(r.value)));
  const domains = all.filter((r) => r.kind === "domain").map((r) => r.value);
  const keywords = all.filter((r) => r.kind === "keyword").map((r) => ({ k: r.value, re: new RegExp(`(?<![\\p{L}\\p{N}])${r.value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u") }));
  const unsub = new Set((db.prepare("SELECT email FROM unsubscribes").all() as { email: string }[]).map((r) => r.email.toLowerCase()));
  return (c) => {
    if (c.do_not_contact) return "Nicht kontaktieren";
    const email = (c.email ?? "").trim().toLowerCase();
    if (email && unsub.has(email)) return "Hat sich abgemeldet";
    if (email && persons.has(email)) return "Person auf der Sperrliste";
    const url = c.linkedin_url ? normalizeLinkedInUrl(c.linkedin_url) : "";
    if (url && persons.has(url)) return "Person auf der Sperrliste";
    const name = normName(`${c.first_name ?? ""} ${c.last_name ?? ""}`);
    if (name && persons.has(name)) return "Person auf der Sperrliste";
    const comp = c.company ? normCompany(c.company) : "";
    if (comp && companies.has(comp)) return "Firma auf der Sperrliste";
    const dom = email.includes("@") ? email.slice(email.lastIndexOf("@") + 1) : "";
    if (dom) for (const d of domains) if (dom === d || dom.endsWith("." + d)) return "Domain auf der Sperrliste";
    if (keywords.length) {
      const hay = [c.company, c.position, c.headline, c.tags].map((x) => (x ?? "").toLowerCase().replace(/\s+/g, " ")).join(" \n ");
      const hit = keywords.find((x) => x.re.test(hay));
      if (hit) return `Stichwort „${hit.k}“ auf der Sperrliste`;
    }
    return null;
  };
}

export const blockReason = (c: Person): string | null => matcher()(c);

/** Für Versand an eine reine Adresse (Serienmail, direkter Versand, Antwort): gibt es dazu Kontakte, gilt die Sperre, sobald einer davon gesperrt ist. */
export function blockReasonForEmail(email: string): string | null {
  const e = email.trim().toLowerCase();
  const m = matcher();
  const found = db.prepare("SELECT * FROM contacts WHERE lower(email) = ?").all(e) as unknown as Person[];
  return m({ email: e }) ?? found.map((c) => m(c)).find(Boolean) ?? null;
}

/** Für Antworten in einer LinkedIn-Unterhaltung: verknüpfter Kontakt, sonst nur der Name der Gegenseite. */
export function blockReasonForConversation(contactId: number | null | undefined, counterpartName?: string | null): string | null {
  const m = matcher();
  if (contactId) {
    const c = db.prepare("SELECT * FROM contacts WHERE id = ?").get(contactId) as unknown as Person | undefined;
    if (c) return m(c);
  }
  const [first = "", ...rest] = (counterpartName ?? "").trim().split(/\s+/);
  return rest.length ? m({ first_name: first, last_name: rest.join(" ") }) : null;
}

/** Für eine Unterhaltung (geplante Antworten): der Kontakt, sonst die Adresse bzw. das LinkedIn-Profil der Gegenseite. */
export function blockReasonForScheduled(conv: { contact_id: number | null; channel: string; counterpart_address: string | null }): string | null {
  if (conv.contact_id) {
    const c = db.prepare("SELECT first_name, last_name, company, position, headline, tags, email, linkedin_url, do_not_contact FROM contacts WHERE id = ?").get(conv.contact_id) as unknown as Person | undefined;
    if (c) return matcher()(c);
  }
  const a = conv.counterpart_address ?? "";
  if (conv.channel === "email") return a ? blockReasonForEmail(a) : null;
  return matcher()({ linkedin_url: a });
}

/** Nach dem Entfernen einer Sperre: Teilnahmen, die nur deswegen beendet wurden und jetzt frei sind, laufen wieder an. */
export function releaseUnblocked(): number {
  const m = matcher();
  const rows = db.prepare(
    `SELECT e.id, c.first_name, c.last_name, c.company, c.position, c.headline, c.tags, c.email, c.linkedin_url, c.do_not_contact
     FROM enrollments e JOIN contacts c ON c.id = e.contact_id WHERE e.state = 'skipped' AND e.last_error LIKE 'Gesperrt%'`).all() as unknown as (Person & { id: number })[];
  const go = db.prepare("UPDATE enrollments SET state = 'active', last_error = NULL, next_run_at = datetime('now', ? || ' minutes') WHERE id = ?");
  let n = 0;
  for (const r of rows) if (!m(r)) { go.run(String(Math.floor(Math.random() * 120)), r.id); n++; }
  return n;
}

/** Laufende Kampagnen-Teilnahmen aller Gesperrten sofort beenden. Gibt die Zahl der Kontakte zurück, die jetzt gesperrt sind. */
export function stopBlocked(): { blocked: number; stopped: number } {
  const m = matcher();
  const rows = db.prepare("SELECT id, first_name, last_name, company, position, headline, tags, email, linkedin_url, do_not_contact FROM contacts").all() as unknown as (Person & { id: number })[];
  const ids = rows.filter((c) => m(c)).map((c) => c.id);
  let stopped = 0;
  const stop = db.prepare("UPDATE enrollments SET state = 'skipped', last_error = 'Gesperrt (Sperrliste)' WHERE contact_id = ? AND state = 'active'");
  for (const id of ids) stopped += Number(stop.run(id).changes);
  return { blocked: ids.length, stopped };
}
