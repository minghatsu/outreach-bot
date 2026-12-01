/**
 * Gemeinsame Inbox: Unterhaltungen und Nachrichten aus LinkedIn und allen E-Mail-Postfächern.
 * Nur additive Tabellen in der Haupt-Datenbank.
 */
import { emitNewInbound } from "../events.ts";
import { createHash } from "node:crypto";
import { db, getSetting, setSetting } from "../db.ts";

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
try { db.exec("ALTER TABLE inbox_conversations ADD COLUMN avatar_url TEXT"); } catch { /* Spalte gibt es schon */ }
// 1 = der andere hat meine letzte Nachricht gesehen (LinkedIn "Gesehen"), 0 = noch nicht bekannt
try { db.exec("ALTER TABLE inbox_conversations ADD COLUMN out_seen INTEGER NOT NULL DEFAULT 0"); } catch { /* Spalte gibt es schon */ }

try { db.exec("ALTER TABLE inbox_conversations ADD COLUMN archived INTEGER NOT NULL DEFAULT 0"); } catch { /* Spalte gibt es schon */ }
try { db.exec("ALTER TABLE inbox_conversations ADD COLUMN reminder_at TEXT"); } catch { /* Spalte gibt es schon */ }

/** Tags eines Kontakts: kommagetrennt gespeichert, hier als Liste. */
export const parseTags = (t: unknown): string[] => String(t ?? "").split(",").map((x) => x.trim()).filter(Boolean);
export function allTags(): string[] {
  const set = new Set<string>();
  for (const r of db.prepare("SELECT tags FROM contacts WHERE tags != ''").all() as { tags: string }[]) for (const t of parseTags(r.tags)) set.add(t);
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

export const MAX_BODY = 20_000;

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

export function contactByEmail(email: string): number | null {
  const r = db.prepare("SELECT id FROM contacts WHERE lower(email) = lower(?) LIMIT 1").get(email) as
    | { id: number }
    | undefined;
  return r?.id ?? null;
}

export function contactByLinkedIn(profileUrl: string | null, fullName: string): number | null {
  if (profileUrl) {
    const r = db.prepare("SELECT id, linkedin_url FROM contacts WHERE lower(linkedin_url) = lower(?) LIMIT 1").get(profileUrl) as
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
    .prepare("SELECT id FROM contacts WHERE lower(trim(first_name || ' ' || last_name)) = ? LIMIT 2")
    .all(name) as { id: number }[];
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
    const r = db.prepare("INSERT INTO contacts (first_name, last_name, linkedin_url) VALUES (?, ?, ?)").run(first, rest.join(" "), profileUrl);
    return Number(r.lastInsertRowid);
  } catch { return null; }
}

/** Einmaliger Nachtrag: bestehende LinkedIn-Unterhaltungen ohne Kontakt bekommen einen. */
export function backfillContacts(): number {
  const rows = db.prepare("SELECT id, counterpart_name, counterpart_address FROM inbox_conversations WHERE channel = 'linkedin' AND contact_id IS NULL AND counterpart_address LIKE 'https://%linkedin.com/%'").all() as { id: number; counterpart_name: string; counterpart_address: string }[];
  let n = 0;
  for (const r of rows) {
    const id = ensureContact(r.counterpart_address, cleanName(r.counterpart_name));
    if (id) { db.prepare("UPDATE inbox_conversations SET contact_id = ? WHERE id = ?").run(id, r.id); n++; }
  }
  return n;
}

export function createConversation(c: {
  channel: Channel;
  threadKey: string;
  contactId: number | null;
  account?: string | null;
  name: string;
  address?: string | null;
  threadUrl?: string | null;
  subject?: string;
  bulk?: boolean;
}): Conversation {
  db.prepare(
    `INSERT OR IGNORE INTO inbox_conversations
       (channel, thread_key, contact_id, account, counterpart_name, counterpart_address, thread_url, subject, bulk, last_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '1970-01-01 00:00:00')`,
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
  );
  return conversationByKey(c.threadKey)!;
}

/**
 * Ein Profilbild, das bei zwei verschiedenen Unterhaltungen auftaucht, gehört meist niemandem davon
 * (eigenes Bild, Platzhalter, Bild der falschen Zeile). Es wird gesperrt und überall entfernt.
 */
function vetAvatar(id: number, url: string | null): string | null {
  if (!url) return null;
  const bad = getSetting<string[]>("badAvatars", []);
  if (bad.includes(url)) return null;
  const other = db.prepare("SELECT id FROM inbox_conversations WHERE avatar_url = ? AND id != ? AND channel = 'linkedin' LIMIT 1").get(url, id);
  if (!other) return url;
  setSetting("badAvatars", [...bad, url].slice(-200));
  db.prepare("UPDATE inbox_conversations SET avatar_url = NULL WHERE avatar_url = ?").run(url);
  return null;
}

/** Beim Start: schon gespeicherte Bilder, die bei mehreren Unterhaltungen vorkommen, sperren und entfernen. */
export function purgeSharedAvatars(): number {
  const dup = db.prepare("SELECT avatar_url AS u FROM inbox_conversations WHERE channel = 'linkedin' AND avatar_url IS NOT NULL AND avatar_url != '' GROUP BY avatar_url HAVING COUNT(*) > 1").all() as { u: string }[];
  if (!dup.length) return 0;
  const bad = getSetting<string[]>("badAvatars", []);
  setSetting("badAvatars", [...new Set([...bad, ...dup.map((d) => d.u)])].slice(-200));
  for (const d of dup) db.prepare("UPDATE inbox_conversations SET avatar_url = NULL WHERE avatar_url = ?").run(d.u);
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
}

export function listConversations(f: ListFilter = {}) {
  const where: string[] = ["c.last_at > '1970-01-01 00:00:00'"];
  const args: (string | number)[] = [];
  if (f.channel) { where.push("c.channel = ?"); args.push(f.channel); }
  if (f.unread) where.push("c.unread > 0");
  if (f.replied) where.push(`${f.replied === "yes" ? "" : "NOT "}EXISTS (SELECT 1 FROM inbox_messages m WHERE m.conversation_id = c.id AND m.direction = 'in')`);
  if (!f.bulk) where.push("(c.bulk = 0 OR c.contact_id IS NOT NULL)");
  if (f.contactId) { where.push("c.contact_id = ?"); args.push(f.contactId); }
  if (f.before) { where.push("c.last_at < ?"); args.push(f.before); }
  if (f.q) {
    const like = `%${f.q.toLowerCase().replace(/[%_]/g, "")}%`;
    where.push(`(lower(c.counterpart_name) LIKE ? OR lower(coalesce(c.counterpart_address,'')) LIKE ?
      OR lower(c.subject) LIKE ? OR lower(c.last_snippet) LIKE ?)`);
    args.push(like, like, like, like);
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
       ORDER BY c.last_at DESC LIMIT ${limit}`,
    )
    .all(...args);
}

export function messagesOf(convId: number): Message[] {
  return db
    .prepare("SELECT * FROM inbox_messages WHERE conversation_id = ? ORDER BY at, id")
    .all(convId) as unknown as Message[];
}

/** Kontaktkarte für die Inbox: Stammdaten, Kampagnen mit Status und die letzten Aktionen. */
export function contactDetail(contactId: number | null) {
  if (!contactId) return null;
  const contact = db.prepare("SELECT id, first_name, last_name, company, position, linkedin_url, email, created_at, enriched_at, enrich_tries, tags, phone, region, headline, birthday, gender, custom_json FROM contacts WHERE id = ?").get(contactId);
  if (!contact) return null;
  const campaigns = db.prepare(
    `SELECT k.id, k.name, e.state, k.active FROM enrollments e JOIN campaigns k ON k.id = e.campaign_id
     WHERE e.contact_id = ? ORDER BY e.id DESC LIMIT 10`).all(contactId);
  const history = db.prepare(
    `SELECT a.id, a.type, a.ok, a.detail, a.at, k.name AS campaign_name
     FROM actions a LEFT JOIN campaigns k ON k.id = a.campaign_id
     WHERE a.contact_id = ? ORDER BY a.at DESC, a.id DESC LIMIT 30`).all(contactId);
  return { ...contact, campaigns, history };
}

export function markRead(convId: number, read = true): void {
  db.prepare("UPDATE inbox_conversations SET unread = ? WHERE id = ?").run(read ? 0 : 1, convId);
}

export function unreadCount(channel?: Channel): number {
  fireReminders();
  const r = db
    .prepare(`SELECT COUNT(*) AS n FROM inbox_conversations WHERE unread > 0 AND archived = 0 AND (bulk = 0 OR contact_id IS NOT NULL)${channel ? " AND channel = ?" : ""}`)
    .get(...(channel ? [channel] : [])) as { n: number };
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

export function syncStatus(): SyncStatus {
  const s = getSetting<Partial<SyncStatus>>("inboxSync", {});
  return {
    email: { ...EMPTY.email, ...s.email },
    linkedin: { ...EMPTY.linkedin, ...s.linkedin },
  };
}

export function setSyncStatus<K extends keyof SyncStatus>(channel: K, patch: Partial<SyncStatus[K]>): void {
  const s = syncStatus();
  s[channel] = { ...s[channel], ...patch };
  setSetting("inboxSync", s);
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
