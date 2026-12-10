/**
 * Gemeinsame Inbox: Unterhaltungen und Nachrichten aus LinkedIn und allen E-Mail-Postfächern.
 * Nur additive Tabellen in der Haupt-Datenbank.
 */
import { emitNewInbound } from "../events.ts";
import { createHash } from "node:crypto";
import { db, getSetting, setSetting } from "../db.ts";
import { MAIN_ACCOUNT, accountKey, currentAccountId, withAccount } from "../scope.ts";
import { byNewest, noteHistory, searchNotes, type HistoryItem } from "../notes.ts";

db.exec(`
CREATE TABLE IF NOT EXISTS inbox_conversations (
  id INTEGER PRIMARY KEY,
  channel TEXT NOT NULL,                 -- 'email' | 'linkedin'
  thread_key TEXT NOT NULL UNIQUE,       -- E-Mail: erste Message-ID des Verlaufs; LinkedIn: Thread-ID
  contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
  account TEXT,                          -- eigenes Postfach (E-Mail)
  counterpart_name TEXT NOT NULL DEFAULT '',
  counterpart_address TEXT,              -- E-Mail-Adresse oder LinkedIn-Profil-URL
  thread_url TEXT,                       -- LinkedIn-Unterhaltung
  subject TEXT NOT NULL DEFAULT '',
  last_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_snippet TEXT NOT NULL DEFAULT '',
  last_direction TEXT NOT NULL DEFAULT 'in',
  unread INTEGER NOT NULL DEFAULT 0,
  bulk INTEGER NOT NULL DEFAULT 0,       -- Newsletter/Massenmail
  remote_preview TEXT                    -- letzte Vorschau aus der LinkedIn-Liste (Änderungserkennung)
);
CREATE INDEX IF NOT EXISTS idx_inbox_conv_last ON inbox_conversations(last_at);
CREATE INDEX IF NOT EXISTS idx_inbox_conv_contact ON inbox_conversations(contact_id);

CREATE TABLE IF NOT EXISTS inbox_messages (
  id INTEGER PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES inbox_conversations(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL UNIQUE,
  direction TEXT NOT NULL,               -- 'in' | 'out'
  sender_name TEXT NOT NULL DEFAULT '',
  sender_address TEXT,
  subject TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  message_id TEXT,                       -- E-Mail Message-ID
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inbox_msg_conv ON inbox_messages(conversation_id, at);
CREATE INDEX IF NOT EXISTS idx_inbox_msg_mid ON inbox_messages(message_id);
`);
// Emoji-Reaktionen auf einzelne LinkedIn-Nachrichten ('me' = von mir, 'them' = vom Gegenüber)
db.exec(`
CREATE TABLE IF NOT EXISTS inbox_reactions (
  message_id INTEGER NOT NULL REFERENCES inbox_messages(id) ON DELETE CASCADE,
  who TEXT NOT NULL,
  emoji TEXT NOT NULL,
  PRIMARY KEY (message_id, who, emoji)
);
`);
try { db.exec("ALTER TABLE inbox_conversations ADD COLUMN avatar_url TEXT"); } catch { /* Spalte gibt es schon */ }
// 1 = der andere hat meine letzte Nachricht gesehen (LinkedIn "Gesehen"), 0 = noch nicht bekannt
try { db.exec("ALTER TABLE inbox_conversations ADD COLUMN out_seen INTEGER NOT NULL DEFAULT 0"); } catch { /* Spalte gibt es schon */ }

try { db.exec("ALTER TABLE inbox_conversations ADD COLUMN archived INTEGER NOT NULL DEFAULT 0"); } catch { /* Spalte gibt es schon */ }
try { db.exec("ALTER TABLE inbox_conversations ADD COLUMN reminder_at TEXT"); } catch { /* Spalte gibt es schon */ }
// Mehrere LinkedIn-Konten: jede Unterhaltung gehört zu einem Konto, bestehende zum Hauptkonto (Nr. 1)
try { db.exec("ALTER TABLE inbox_conversations ADD COLUMN account_id INTEGER NOT NULL DEFAULT 1"); } catch { /* Spalte gibt es schon */ }
db.exec("CREATE INDEX IF NOT EXISTS idx_inbox_conv_account ON inbox_conversations(account_id, last_at)");

/**
 * Schlüssel einer LinkedIn-Unterhaltung. Das Hauptkonto behält `li:<Nr>`; bei anderen Konten hängt die Kontonummer
 * dran, denn dieselbe Unterhaltung kann in zwei Postfächern vorkommen (zwei eigene Konten schreiben sich) und
 * darf nicht zusammenfallen.
 */
export const acctSuffix = (accountId = currentAccountId()) => (accountId === MAIN_ACCOUNT ? "" : `@a${accountId}`);
export const liThreadKey = (threadId: string, accountId = currentAccountId()) => `li:${threadId}${acctSuffix(accountId)}`;
/** Umkehrung: LinkedIn-Unterhaltungs-Nr. aus dem Schlüssel. */
export const liThreadId = (threadKey: string) => threadKey.slice(3).replace(/@a\d+$/, "");

/** Tags eines Kontakts: kommagetrennt gespeichert, hier als Liste. */
const parseTags = (t: unknown): string[] => String(t ?? "").split(",").map((x) => x.trim()).filter(Boolean);
export function allTags(): string[] {
  const set = new Set<string>();
  for (const r of db.prepare("SELECT tags FROM contacts WHERE tags != '' AND account_id = ?").all(currentAccountId()) as { tags: string }[]) for (const t of parseTags(r.tags)) set.add(t);
  return [...set].sort((a, b) => a.localeCompare(b, "de"));
}
/** Unterhaltung samt Nachrichten aus der lokalen Inbox löschen. */
export function deleteConversation(convId: number): void {
  db.prepare("DELETE FROM inbox_conversations WHERE id = ?").run(convId);
}

export function setArchived(convId: number, archived: boolean): void {
  db.prepare("UPDATE inbox_conversations SET archived = ? WHERE id = ?").run(archived ? 1 : 0, convId);
}
/** Erinnerung in n Tagen (null = löschen). Fällige Erinnerungen setzen die Unterhaltung wieder auf ungelesen. */
export function setReminder(convId: number, days: number | null): void {
  db.prepare("UPDATE inbox_conversations SET reminder_at = CASE WHEN ? IS NULL THEN NULL ELSE datetime('now', '+' || ? || ' days') END WHERE id = ?").run(days, days, convId);
}
function fireReminders(): void {
  db.prepare("UPDATE inbox_conversations SET unread = 1, archived = 0, reminder_at = NULL WHERE reminder_at IS NOT NULL AND reminder_at <= datetime('now')").run();
}

/** LinkedIn hängt dem Namen unsichtbar „Status: online/offline …“ an. */
export function cleanName(n: string): string {
  return (n ?? "").replace(/\s*(Online-)?Status\s*:.*$/i, "").trim();
}
for (const r of db.prepare("SELECT id, counterpart_name FROM inbox_conversations WHERE counterpart_name LIKE '%Status%:%'").all() as { id: number; counterpart_name: string }[]) {
  db.prepare("UPDATE inbox_conversations SET counterpart_name = ? WHERE id = ?").run(cleanName(r.counterpart_name), r.id);
}

export type Channel = "email" | "linkedin";
export type Direction = "in" | "out";

export interface Conversation {
  id: number;
  channel: Channel;
  thread_key: string;
  contact_id: number | null;
  account: string | null;
  counterpart_name: string;
  counterpart_address: string | null;
  thread_url: string | null;
  subject: string;
  last_at: string;
  last_snippet: string;
  last_direction: Direction;
  unread: number;
  bulk: number;
  remote_preview: string | null;
  avatar_url: string | null;
  out_seen: number;
  account_id: number;
}

export interface Message {
  id: number;
  conversation_id: number;
  external_id: string;
  direction: Direction;
  sender_name: string;
  sender_address: string | null;
  subject: string;
  body: string;
  message_id: string | null;
  at: string;
}

const MAX_BODY = 20_000;

export function sha(s: string): string {
  return createHash("sha1").update(s).digest("hex").slice(0, 24);
}

/** SQLite-UTC-Format "YYYY-MM-DD HH:MM:SS". */
export function sqlTime(d: Date): string {
  return d.toISOString().replace("T", " ").slice(0, 19);
}

export function snippet(text: string, n = 140): string {
  const s = text.replace(/\s+/g, " ").trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

export function getConversation(id: number): Conversation | undefined {
  return db.prepare("SELECT * FROM inbox_conversations WHERE id = ?").get(id) as Conversation | undefined;
}

/** Wie getConversation, aber nur wenn die Unterhaltung zum aktuellen Konto gehört (für Routen). */
export function getConversationInScope(id: number): Conversation | undefined {
  return db.prepare("SELECT * FROM inbox_conversations WHERE id = ? AND account_id = ?").get(id, currentAccountId()) as Conversation | undefined;
}

export function conversationByKey(key: string): Conversation | undefined {
  return db.prepare("SELECT * FROM inbox_conversations WHERE thread_key = ?").get(key) as Conversation | undefined;
}

export function conversationOfMessageIds(ids: string[]): Conversation | undefined {
  for (const mid of ids) {
    const r = db
      .prepare(
        `SELECT c.* FROM inbox_messages m JOIN inbox_conversations c ON c.id = m.conversation_id
         WHERE m.message_id = ? LIMIT 1`,
      )
      .get(mid) as Conversation | undefined;
    if (r) return r;
  }
  return undefined;
}

/** Kontakt zu einer E-Mail-Adresse (Mail-Postfächer sind für alle Konten gemeinsam, das Konto ergibt sich aus dem Kontakt). */
export function contactRowByEmail(email: string): { id: number; account_id: number } | null {
  const r = db.prepare(
    `SELECT id, account_id FROM contacts WHERE lower(email) = lower(?)
     ORDER BY
       EXISTS (SELECT 1 FROM inbox_conversations c WHERE c.account_id = contacts.account_id AND lower(c.counterpart_address) = lower(?)) DESC,
       EXISTS (SELECT 1 FROM enrollments e WHERE e.contact_id = contacts.id AND e.state = 'active') DESC,
       id LIMIT 1`).get(email, email) as
    | { id: number; account_id: number }
    | undefined;
  return r ?? null;
}
export function accountOfContact(contactId: number): number {
  const r = db.prepare("SELECT account_id FROM contacts WHERE id = ?").get(contactId) as { account_id: number } | undefined;
  return r?.account_id ?? MAIN_ACCOUNT;
}

export function contactByLinkedIn(profileUrl: string | null, fullName: string): number | null {
  if (profileUrl) {
    // nur Kontakte des aktuellen Kontos: eine Person gehört nur zu einem Konto, bei einem anderen Konto bleibt sie unverknüpft
    const r = db.prepare("SELECT id, linkedin_url FROM contacts WHERE lower(linkedin_url) = lower(?) AND account_id = ? LIMIT 1").get(profileUrl, currentAccountId()) as
      | { id: number; linkedin_url: string }
      | undefined;
    if (r) {
      // früher kleingeschriebene interne Kennungen (ACoAA…) durch die richtige Schreibweise ersetzen
      if (r.linkedin_url !== profileUrl && /\/in\/ACo/.test(profileUrl)) {
        try { db.prepare("UPDATE contacts SET linkedin_url = ? WHERE id = ?").run(profileUrl, r.id); } catch { /* Adresse schon vergeben */ }
      }
      return r.id;
    }
  }
  const name = fullName.trim().toLowerCase();
  if (!name) return null;
  const rows = db
    .prepare("SELECT id FROM contacts WHERE lower(trim(first_name || ' ' || last_name)) = ? AND account_id = ? LIMIT 2")
    .all(name, currentAccountId()) as { id: number }[];
  return rows.length === 1 ? rows[0].id : null; // nur eindeutige Namen zuordnen
}

/** Legt zu einem Gesprächspartner automatisch einen Kontakt an (nur mit LinkedIn-Profil und echtem Namen). */
export function ensureContact(profileUrl: string | null, fullName: string): number | null {
  const name = fullName.trim();
  if (!profileUrl || !name || /^linkedin[\s-]*mitglied$|^linkedin member$/i.test(name)) return null;
  const known = contactByLinkedIn(profileUrl, "");
  if (known) return known;
  const [first, ...rest] = name.split(/\s+/);
  try {
    const r = db.prepare("INSERT INTO contacts (first_name, last_name, linkedin_url, account_id) VALUES (?, ?, ?, ?)").run(first, rest.join(" "), profileUrl, currentAccountId());
    return Number(r.lastInsertRowid);
  } catch { return null; }
}

/** Einmaliger Nachtrag: bestehende LinkedIn-Unterhaltungen ohne Kontakt bekommen einen. */
export function backfillContacts(): number {
  const rows = db.prepare("SELECT id, account_id, counterpart_name, counterpart_address FROM inbox_conversations WHERE channel = 'linkedin' AND contact_id IS NULL AND counterpart_address LIKE 'https://%linkedin.com/%'").all() as { id: number; account_id: number; counterpart_name: string; counterpart_address: string }[];
  let n = 0;
  for (const r of rows) {
    const id = withAccount(r.account_id, () => ensureContact(r.counterpart_address, cleanName(r.counterpart_name)));
    if (id) { db.prepare("UPDATE inbox_conversations SET contact_id = ? WHERE id = ?").run(id, r.id); n++; }
  }
  return n;
}

export function createConversation(c: {
  channel: Channel;
  threadKey: string;
  contactId: number | null;
  account?: string | null;
  /** LinkedIn-Konto, zu dem die Unterhaltung gehört (Standard: das aktuelle) */
  accountId?: number;
  name: string;
  address?: string | null;
  threadUrl?: string | null;
  subject?: string;
  bulk?: boolean;
}): Conversation {
  db.prepare(
    `INSERT OR IGNORE INTO inbox_conversations
       (channel, thread_key, contact_id, account, counterpart_name, counterpart_address, thread_url, subject, bulk, last_at, account_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '1970-01-01 00:00:00', ?)`,
  ).run(
    c.channel,
    c.threadKey,
    c.contactId,
    c.account ?? null,
    c.name,
    c.address ?? null,
    c.threadUrl ?? null,
    c.subject ?? "",
    c.bulk ? 1 : 0,
    c.accountId ?? currentAccountId(),
  );
  return conversationByKey(c.threadKey)!;
}

/**
 * Ein Profilbild, das bei zwei verschiedenen Unterhaltungen auftaucht, gehört meist niemandem davon
 * (eigenes Bild, Platzhalter, Bild der falschen Zeile). Es wird gesperrt und überall entfernt.
 */
function vetAvatar(id: number, url: string | null): string | null {
  if (!url) return null;
  // gesperrte Bilder und Prüfung gelten je Konto: zwei eigene Konten dürfen dasselbe Bild legitim haben
  const acc = (db.prepare("SELECT account_id FROM inbox_conversations WHERE id = ?").get(id) as { account_id: number } | undefined)?.account_id ?? MAIN_ACCOUNT;
  const key = accountKey("badAvatars", acc);
  const bad = getSetting<string[]>(key, []);
  if (bad.includes(url)) return null;
  const other = db.prepare("SELECT id FROM inbox_conversations WHERE avatar_url = ? AND id != ? AND channel = 'linkedin' AND account_id = ? LIMIT 1").get(url, id, acc);
  if (!other) return url;
  setSetting(key, [...bad, url].slice(-200));
  db.prepare("UPDATE inbox_conversations SET avatar_url = NULL WHERE avatar_url = ? AND account_id = ?").run(url, acc);
  return null;
}

/** Beim Start: schon gespeicherte Bilder, die bei mehreren Unterhaltungen vorkommen, sperren und entfernen. */
export function purgeSharedAvatars(): number {
  const dup = db.prepare("SELECT avatar_url AS u, account_id AS a FROM inbox_conversations WHERE channel = 'linkedin' AND avatar_url IS NOT NULL AND avatar_url != '' GROUP BY avatar_url, account_id HAVING COUNT(*) > 1").all() as { u: string; a: number }[];
  if (!dup.length) return 0;
  for (const acc of new Set(dup.map((d) => d.a))) {
    const key = accountKey("badAvatars", acc);
    setSetting(key, [...new Set([...getSetting<string[]>(key, []), ...dup.filter((d) => d.a === acc).map((d) => d.u)])].slice(-200));
  }
  for (const d of dup) db.prepare("UPDATE inbox_conversations SET avatar_url = NULL WHERE avatar_url = ? AND account_id = ?").run(d.u, d.a);
  return dup.length;
}

export function updateConversation(id: number, fields: Partial<Omit<Conversation, "id">>): void {
  if ("avatar_url" in fields) fields = { ...fields, avatar_url: vetAvatar(id, fields.avatar_url ?? null) };
  const keys = Object.keys(fields).filter((k) => /^[a-z_]+$/.test(k));
  if (!keys.length) return;
  db.prepare(`UPDATE inbox_conversations SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(
    ...keys.map((k) => (fields as Record<string, string | number | null>)[k] ?? null),
    id,
  );
}

/**
 * Speichert eine Nachricht, wenn sie noch nicht da ist. Gleiche eigene Nachrichten mit gleichem Text
 * innerhalb von 3 Tagen gelten als Duplikat (z. B. vom Planer gesendet und später beim Abruf wiedergefunden).
 * `historic` (erster Import alter Nachrichten) zählt nicht als ungelesen. Gibt true zurück, wenn sie neu war.
 */
export function addMessage(convId: number, m: {
  externalId: string;
  direction: Direction;
  senderName: string;
  senderAddress?: string | null;
  subject?: string;
  body: string;
  messageId?: string | null;
  at: Date;
  historic?: boolean;
}): boolean {
  if (db.prepare("SELECT 1 FROM inbox_messages WHERE external_id = ?").get(m.externalId)) return false;
  const body = m.body.slice(0, MAX_BODY);
  const at = sqlTime(m.at);
  if (m.direction === "out" && body.trim()) {
    const dup = db
      .prepare(
        `SELECT id FROM inbox_messages WHERE conversation_id = ? AND direction = 'out' AND body = ?
         AND abs(julianday(at) - julianday(?)) < 3 LIMIT 1`,
      )
      .get(convId, body, at);
    if (dup) return false;
  }
  const latest = (dir: Direction) =>
    (db.prepare("SELECT max(at) AS t FROM inbox_messages WHERE conversation_id = ? AND direction = ?").get(convId, dir) as { t: string | null }).t;
  const lastOut = latest("out");
  const lastIn = latest("in");
  db.prepare(
    `INSERT INTO inbox_messages (conversation_id, external_id, direction, sender_name, sender_address, subject, body, message_id, at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(convId, m.externalId, m.direction, m.senderName, m.senderAddress ?? null, m.subject ?? "", body, m.messageId ?? null, at);

  const conv = getConversation(convId)!;
  if (at >= conv.last_at) {
    updateConversation(convId, {
      last_at: at,
      last_snippet: snippet(body || m.subject || ""),
      last_direction: m.direction,
    });
    // neue letzte Nachricht: „Gesehen“ galt der vorherigen
    db.prepare("UPDATE inbox_conversations SET out_seen = 0 WHERE id = ?").run(convId);
  }
  if (m.direction === "in") {
    // nur zählen, wenn sie nach meiner letzten eigenen Nachricht kam
    if (!m.historic && (!lastOut || at > lastOut)) {
      // eine neue Antwort holt die Unterhaltung aus dem Archiv
      db.prepare("UPDATE inbox_conversations SET unread = unread + 1, archived = 0 WHERE id = ?").run(convId);
      emitNewInbound({
        channel: conv.channel,
        conversationId: convId,
        name: m.senderName || conv.counterpart_name || "Unbekannt",
        preview: snippet(body || m.subject || "", 100),
        account: conv.account ?? null,
        bulk: !!conv.bulk && conv.contact_id == null,
      });
    }
  } else if (!lastIn || at >= lastIn) {
    // eigene Antwort nach der letzten eingehenden: die Unterhaltung gilt als gelesen
    db.prepare("UPDATE inbox_conversations SET unread = 0 WHERE id = ?").run(convId);
  }
  return true;
}

export interface ListFilter {
  channel?: Channel;
  unread?: boolean;
  /** 'none' = nur von mir geschrieben, nie eine Antwort; 'yes' = Gegenüber hat geantwortet */
  replied?: "none" | "yes";
  bulk?: boolean;
  q?: string;
  contactId?: number;
  planned?: boolean;
  reminder?: boolean;
  tagsIn?: string[];
  tagsOut?: string[];
  archived?: boolean;
  /** interne Aufrufer: archivierte Unterhaltungen mitnehmen */
  anyArchive?: boolean;
  last?: "in" | "out";
  from?: string;
  to?: string;
  limit?: number;
  before?: string;
  /** zusammen mit before: bei gleicher Zeit nur Unterhaltungen mit kleinerer Nummer (nichts geht an der Seitengrenze verloren) */
  beforeId?: number;
  /** E-Mail-Postfach */
  account?: string;
}

export function listConversations(f: ListFilter = {}) {
  const where: string[] = ["c.last_at > '1970-01-01 00:00:00'", "c.account_id = ?"];
  const args: (string | number)[] = [currentAccountId()];
  if (f.channel) { where.push("c.channel = ?"); args.push(f.channel); }
  if (f.account) { where.push("lower(c.account) = ?"); args.push(f.account.toLowerCase()); }
  if (f.unread) where.push("c.unread > 0");
  if (f.replied) where.push(`${f.replied === "yes" ? "" : "NOT "}EXISTS (SELECT 1 FROM inbox_messages m WHERE m.conversation_id = c.id AND m.direction = 'in')`);
  if (!f.bulk) where.push("(c.bulk = 0 OR c.contact_id IS NOT NULL)");
  if (f.contactId) { where.push("c.contact_id = ?"); args.push(f.contactId); }
  if (f.before && f.beforeId) { where.push("(c.last_at < ? OR (c.last_at = ? AND c.id < ?))"); args.push(f.before, f.before, f.beforeId); }
  else if (f.before) { where.push("c.last_at < ?"); args.push(f.before); }
  if (f.q) {
    const like = `%${f.q.toLowerCase().replace(/[%_]/g, "")}%`;
    // auch Kontakte, in deren Notizen der Suchtext steht
    const noteIds = searchNotes(f.q).map((h) => h.contact_id);
    where.push(`(lower(c.counterpart_name) LIKE ? OR lower(coalesce(c.counterpart_address,'')) LIKE ?
      OR lower(c.subject) LIKE ? OR lower(c.last_snippet) LIKE ?${noteIds.length ? ` OR c.contact_id IN (${noteIds.map(() => "?").join(",")})` : ""})`);
    args.push(like, like, like, like, ...noteIds);
  }
  if (!f.anyArchive) where.push(f.archived ? "c.archived = 1" : "c.archived = 0");
  if (f.planned) where.push("EXISTS (SELECT 1 FROM enrollments e WHERE e.contact_id = c.contact_id AND e.state = 'active')");
  if (f.reminder) where.push("c.reminder_at IS NOT NULL");
  if (f.last) { where.push("c.last_direction = ?"); args.push(f.last); }
  if (f.from) { where.push("c.last_at >= ?"); args.push(`${f.from} 00:00:00`); }
  if (f.to) { where.push("c.last_at <= ?"); args.push(`${f.to} 23:59:59`); }
  // Tags: kommagetrennt gespeichert, daher mit Kommas umrahmt vergleichen
  for (const t of f.tagsIn ?? []) { where.push("(',' || replace(coalesce(k.tags,''), ', ', ',') || ',') LIKE ?"); args.push(`%,${t.replace(/[%_]/g, "")},%`); }
  for (const t of f.tagsOut ?? []) { where.push("(',' || replace(coalesce(k.tags,''), ', ', ',') || ',') NOT LIKE ?"); args.push(`%,${t.replace(/[%_]/g, "")},%`); }
  fireReminders();
  const limit = Math.min(Math.max(Number(f.limit) || 50, 1), 200);
  return db
    .prepare(
      `SELECT c.id, c.channel, c.contact_id, c.account, c.counterpart_name, c.counterpart_address, c.thread_url,
              c.subject, c.last_at, c.last_snippet, c.last_direction, c.unread, c.bulk, c.avatar_url, c.out_seen, c.archived, c.reminder_at,
              k.first_name, k.last_name, k.company, k.position, k.linkedin_url, k.email,
              EXISTS (SELECT 1 FROM inbox_messages m WHERE m.conversation_id = c.id AND m.direction = 'in') AS replied,
              (SELECT e.state FROM enrollments e WHERE e.contact_id = c.contact_id ORDER BY e.id DESC LIMIT 1) AS sequence_state
       FROM inbox_conversations c LEFT JOIN contacts k ON k.id = c.contact_id
       WHERE ${where.join(" AND ")}
       ORDER BY c.last_at DESC, c.id DESC LIMIT ${limit}`,
    )
    .all(...args);
}

/** LinkedIn-Zahlen für die Handy-Inbox: alle, noch ohne Antwort (Gesendet) und mit Antwort (Antworten). Gleiche Regel wie die Liste. */
export function linkedinCounts(): { all: number; sent: number; replied: number } {
  const r = db.prepare(
    `SELECT COUNT(*) AS n, COALESCE(SUM(EXISTS (SELECT 1 FROM inbox_messages m WHERE m.conversation_id = c.id AND m.direction = 'in')), 0) AS replied
     FROM inbox_conversations c WHERE c.channel = 'linkedin' AND c.account_id = ? AND c.last_at > '1970-01-01 00:00:00' AND (c.bulk = 0 OR c.contact_id IS NOT NULL) AND c.archived = 0`,
  ).get(currentAccountId()) as { n: number; replied: number };
  return { all: r.n, sent: r.n - r.replied, replied: r.replied };
}

export function messagesOf(convId: number): Message[] {
  return db
    .prepare("SELECT * FROM inbox_messages WHERE conversation_id = ? ORDER BY at, id")
    .all(convId) as unknown as Message[];
}

/** Reaktionen, die LinkedIn zur Auswahl anbietet (Reihenfolge = Anzeige). */
export const REACTION_EMOJIS = ["👍", "❤️", "😂", "👏", "😮", "😢"] as const;
export type Reactions = { me: string[]; them: string[] };

/** Nachrichten samt Reaktionen (nur LinkedIn kennt sie). */
export function messagesWithReactions(convId: number): (Message & { reactions: Reactions })[] {
  const byMsg = new Map<number, Reactions>();
  for (const r of db.prepare("SELECT r.message_id, r.who, r.emoji FROM inbox_reactions r JOIN inbox_messages m ON m.id = r.message_id WHERE m.conversation_id = ? ORDER BY r.rowid").all(convId) as { message_id: number; who: "me" | "them"; emoji: string }[]) {
    const e = byMsg.get(r.message_id) ?? { me: [], them: [] };
    e[r.who].push(r.emoji);
    byMsg.set(r.message_id, e);
  }
  return messagesOf(convId).map((m) => ({ ...m, reactions: byMsg.get(m.id) ?? { me: [], them: [] } }));
}
export function messageInConversation(convId: number, messageId: number): Message | undefined {
  return db.prepare("SELECT * FROM inbox_messages WHERE id = ? AND conversation_id = ?").get(messageId, convId) as unknown as Message | undefined;
}
/** Wie oft derselbe Text in dieser Unterhaltung nach der Nachricht noch vorkommt (zum Wiederfinden auf der LinkedIn-Seite, von unten gezählt). */
export function laterSameText(m: Message): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM inbox_messages WHERE conversation_id = ? AND body = ? AND (at > ? OR (at = ? AND id > ?))").get(m.conversation_id, m.body, m.at, m.at, m.id) as { n: number }).n;
}
export function setReaction(messageId: number, who: "me" | "them", emoji: string, on: boolean): void {
  if (on) db.prepare("INSERT OR IGNORE INTO inbox_reactions (message_id, who, emoji) VALUES (?, ?, ?)").run(messageId, who, emoji);
  else db.prepare("DELETE FROM inbox_reactions WHERE message_id = ? AND who = ? AND emoji = ?").run(messageId, who, emoji);
}
/** Stand von LinkedIn übernehmen: ersetzt die Reaktionen dieser Nachricht (beider Seiten). */
export function replaceReactions(messageId: number, r: { me: string[]; them: string[] }): void {
  db.prepare("DELETE FROM inbox_reactions WHERE message_id = ?").run(messageId);
  for (const who of ["me", "them"] as const) for (const e of new Set(r[who])) setReaction(messageId, who, e.slice(0, 16), true);
}
export function messageIdByExternal(externalId: string): number | null {
  return (db.prepare("SELECT id FROM inbox_messages WHERE external_id = ?").get(externalId) as { id: number } | undefined)?.id ?? null;
}

/** Kontaktkarte für die Inbox: Stammdaten, Kampagnen mit Status und die letzten Aktionen. */
export function contactDetail(contactId: number | null) {
  if (!contactId) return null;
  const contact = db.prepare("SELECT id, first_name, last_name, company, position, linkedin_url, email, created_at, enriched_at, enrich_tries, tags, phone, region, headline, birthday, gender, custom_json, do_not_contact FROM contacts WHERE id = ? AND account_id = ?").get(contactId, currentAccountId());
  if (!contact) return null;
  const campaigns = db.prepare(
    `SELECT k.id, k.name, e.state, k.active FROM enrollments e JOIN campaigns k ON k.id = e.campaign_id
     WHERE e.contact_id = ? ORDER BY e.id DESC LIMIT 10`).all(contactId);
  const history = db.prepare(
    `SELECT a.id, a.type, a.ok, a.detail, a.at, k.name AS campaign_name
     FROM actions a LEFT JOIN campaigns k ON k.id = a.campaign_id
     WHERE a.contact_id = ? ORDER BY a.at DESC, a.id DESC LIMIT 30`).all(contactId) as unknown as HistoryItem[];
  const merged = [...history, ...noteHistory(contactId, 30)].sort(byNewest).slice(0, 30);
  return { ...contact, campaigns, history: merged };
}

export function markRead(convId: number, read = true): void {
  db.prepare("UPDATE inbox_conversations SET unread = ? WHERE id = ?").run(read ? 0 : 1, convId);
}

/** Gleicht „ungelesen“ mit dem Posteingang ab: Unterhaltungen ohne ungelesene Mail dort gelten als gelesen. */
export function reconcileEmailUnread(account: string, unseenIds: Set<string>, raise = false): void {
  // raise: eine Mail wurde ausdrücklich auf „ungelesen“ gesetzt, dann auch Unterhaltungen mit ungelesener Mail wieder anheben
  const rows = db.prepare(`SELECT id, unread FROM inbox_conversations WHERE channel = 'email' AND account = ?${raise ? "" : " AND unread > 0"}`).all(account) as { id: number; unread: number }[];
  for (const { id, unread } of rows) {
    const mids = (db.prepare("SELECT message_id FROM inbox_messages WHERE conversation_id = ? AND direction = 'in'").all(id) as { message_id: string | null }[]).map((m) => m.message_id);
    if (!mids.length || mids.some((m) => !m)) continue; // ohne Message-ID nicht entscheidbar
    const open = mids.some((m) => m && unseenIds.has(m));
    if (open && raise && !unread) db.prepare("UPDATE inbox_conversations SET unread = 1 WHERE id = ?").run(id);
    else if (!open && unread) db.prepare("UPDATE inbox_conversations SET unread = 0 WHERE id = ?").run(id);
  }
}

/**
 * Ungelesene Mails im Posteingang je Postfach, wie das Postfach sie zählt (inkl. Newsletter, jede Mail einzeln).
 * Das ist die Zahl, die auch die Mailliste zeigt; sie gilt für Reiter, Seitenleiste, Taskleiste, Handy und Ordnerliste.
 */
const imapUnseen = new Map<string, number>();
export function setImapUnseen(mailbox: string, n: number): void { imapUnseen.set(mailbox, n); }
/** Nur für Tests. */
export function __clearImapUnseen(): void { imapUnseen.clear(); }

/** Ungelesene Mails (E-Mail: laut Postfach, sobald abgeglichen) bzw. Unterhaltungen (LinkedIn) des aktuellen Kontos. */
export function unreadCount(channel?: Channel, mailbox?: string): number {
  if (channel === "email" && mailbox && imapUnseen.has(mailbox)) return imapUnseen.get(mailbox)!;
  fireReminders();
  const r = db
    .prepare(`SELECT COUNT(*) AS n FROM inbox_conversations WHERE unread > 0 AND archived = 0 AND account_id = ? AND (bulk = 0 OR contact_id IS NOT NULL)${channel ? " AND channel = ?" : ""}${mailbox ? " AND account = ?" : ""}`)
    .get(...[currentAccountId(), ...(channel ? [channel] : []), ...(mailbox ? [mailbox] : [])]) as { n: number };
  return Number(r.n);
}

// ---- Abrufstatus ----

export interface SyncStatus {
  email: { lastRun: string | null; lastOk: string | null; error: string | null; imported: number };
  linkedin: { lastRun: string | null; lastOk: string | null; error: string | null; imported: number; nextRun: string | null; opensToday: { day: string; n: number } };
}

const EMPTY: SyncStatus = {
  email: { lastRun: null, lastOk: null, error: null, imported: 0 },
  linkedin: { lastRun: null, lastOk: null, error: null, imported: 0, nextRun: null, opensToday: { day: "", n: 0 } },
};

/**
 * E-Mail-Abruf gilt für alle (die Postfächer sind gemeinsam), der LinkedIn-Abruf je Konto.
 * Das Hauptkonto behält den alten Schlüssel `inboxSync`, weitere Konten bekommen `inboxSync:<Nr>` (nur LinkedIn).
 */
export function syncStatus(): SyncStatus {
  const main = getSetting<Partial<SyncStatus>>("inboxSync", {});
  const li = currentAccountId() === MAIN_ACCOUNT ? main.linkedin : getSetting<Partial<SyncStatus["linkedin"]>>(accountKey("inboxSync"), {});
  return {
    email: { ...EMPTY.email, ...main.email },
    linkedin: { ...EMPTY.linkedin, ...li },
  };
}

export function setSyncStatus<K extends keyof SyncStatus>(channel: K, patch: Partial<SyncStatus[K]>): void {
  const next = { ...syncStatus()[channel], ...patch };
  if (channel === "linkedin" && currentAccountId() !== MAIN_ACCOUNT) {
    setSetting(accountKey("inboxSync"), next);
    return;
  }
  setSetting("inboxSync", { ...getSetting<Partial<SyncStatus>>("inboxSync", {}), [channel]: next });
}

/** Merkt sich pro Postfach und Ordner die zuletzt gelesene UID. */
export function folderCursor(key: string): { validity: string; lastUid: number } | null {
  return getSetting<Record<string, { validity: string; lastUid: number }>>("inboxImapCursor", {})[key] ?? null;
}

export function setFolderCursor(key: string, v: { validity: string; lastUid: number }): void {
  const all = getSetting<Record<string, { validity: string; lastUid: number }>>("inboxImapCursor", {});
  all[key] = v;
  setSetting("inboxImapCursor", all);
}
