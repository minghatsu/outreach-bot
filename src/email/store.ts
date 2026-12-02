/** Zusätzliche Tabellen für das E-Mail-Modul (nur additiv zur Haupt-Datenbank). */
import { randomBytes } from "node:crypto";
import { db, getSetting, setSetting } from "../db.ts";
import { getLimits, limitDayStart } from "../limits.ts";
import { unsubscribeToken, type ThreadParent } from "./compose.ts";

db.exec(`
CREATE TABLE IF NOT EXISTS email_messages (
  id INTEGER PRIMARY KEY,
  account TEXT NOT NULL,
  to_email TEXT NOT NULL,
  message_id TEXT NOT NULL UNIQUE,
  subject TEXT NOT NULL,
  root_subject TEXT NOT NULL,
  references_json TEXT NOT NULL DEFAULT '[]',
  unsub_token TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_email_messages_to ON email_messages(to_email, at);
CREATE INDEX IF NOT EXISTS idx_email_messages_token ON email_messages(unsub_token);
CREATE INDEX IF NOT EXISTS idx_email_messages_account_at ON email_messages(account, at);

-- Verarbeitete eingehende Mails (verhindert doppelte Auswertung)
CREATE TABLE IF NOT EXISTS email_inbound (
  key TEXT PRIMARY KEY,
  account TEXT NOT NULL,
  from_email TEXT,
  kind TEXT NOT NULL,
  emails_json TEXT NOT NULL DEFAULT '[]',
  subject TEXT,
  detail TEXT,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_email_inbound_at ON email_inbound(at);

-- Grund, warum eine Adresse auf der Sperrliste steht (die Liste selbst ist "unsubscribes")
CREATE TABLE IF NOT EXISTS email_suppression_reasons (
  email TEXT PRIMARY KEY,
  reason TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

/** Geheimer Schlüssel für Abmelde-Codes; wird beim ersten Start erzeugt und in der Datenbank gespeichert. */
export function unsubscribeSecret(): string {
  const fromEnv = process.env.EMAIL_UNSUBSCRIBE_SECRET;
  if (fromEnv) return fromEnv;
  let s = getSetting<string | null>("emailUnsubscribeSecret", null);
  if (!s) {
    s = randomBytes(24).toString("hex");
    setSetting("emailUnsubscribeSecret", s);
  }
  return s;
}

export function tokenFor(email: string): string {
  return unsubscribeToken(email, unsubscribeSecret());
}

export function suppress(email: string, reason: string): void {
  const e = email.trim().toLowerCase();
  db.prepare("INSERT OR IGNORE INTO unsubscribes (email) VALUES (?)").run(e);
  db.prepare(
    "INSERT INTO email_suppression_reasons (email, reason) VALUES (?, ?) ON CONFLICT(email) DO NOTHING",
  ).run(e, reason);
}

export function unsuppress(email: string): void {
  const e = email.trim().toLowerCase();
  db.prepare("DELETE FROM unsubscribes WHERE email = ?").run(e);
  db.prepare("DELETE FROM email_suppression_reasons WHERE email = ?").run(e);
}

export function recordSent(m: {
  account: string;
  to: string;
  messageId: string;
  subject: string;
  rootSubject: string;
  references: string[];
}): void {
  db.prepare(
    `INSERT OR IGNORE INTO email_messages (account, to_email, message_id, subject, root_subject, references_json, unsub_token)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    m.account,
    m.to.toLowerCase(),
    m.messageId,
    m.subject,
    m.rootSubject,
    JSON.stringify(m.references),
    tokenFor(m.to),
  );
}

/** Letzte Mail an diese Person innerhalb von 90 Tagen, als Grundlage für Folge-Mails im selben Verlauf. */
export function lastSentTo(to: string): (ThreadParent & { account: string }) | null {
  const row = db
    .prepare(
      `SELECT account, message_id, root_subject, references_json FROM email_messages
       WHERE to_email = ? AND at >= datetime('now', '-90 days') ORDER BY id DESC LIMIT 1`,
    )
    .get(to.toLowerCase()) as
    | { account: string; message_id: string; root_subject: string; references_json: string }
    | undefined;
  if (!row) return null;
  return {
    account: row.account,
    messageId: row.message_id,
    rootSubject: row.root_subject,
    references: JSON.parse(row.references_json) as string[],
  };
}

/** Mails, die ein Postfach im heutigen Limit-Tag gesendet hat (seit Mitternacht, bei Nachtschichten seit deren Ende). */
export function sentTodayBy(account: string, now = new Date()): number {
  const start = limitDayStart(getLimits(), now);
  const iso = start.toISOString().replace("T", " ").slice(0, 19);
  const r = db
    .prepare("SELECT COUNT(*) AS n FROM email_messages WHERE account = ? AND at >= ?")
    .get(account, iso) as { n: number };
  return Number(r.n);
}

export function recipientOfMessageId(id: string): string | null {
  const r = db.prepare("SELECT to_email FROM email_messages WHERE message_id = ?").get(id.trim()) as
    | { to_email: string }
    | undefined;
  return r?.to_email ?? null;
}

export function wasSentTo(email: string): boolean {
  return !!db.prepare("SELECT 1 FROM email_messages WHERE to_email = ? LIMIT 1").get(email.trim().toLowerCase());
}

export function recipientOfToken(token: string): string | null {
  const r = db.prepare("SELECT to_email FROM email_messages WHERE unsub_token = ? LIMIT 1").get(token) as
    | { to_email: string }
    | undefined;
  return r?.to_email ?? null;
}

export function inboundSeen(key: string): boolean {
  return !!db.prepare("SELECT 1 FROM email_inbound WHERE key = ?").get(key);
}

export function recordInbound(r: {
  key: string;
  account: string;
  from: string;
  kind: string;
  emails: string[];
  subject: string;
  detail: string;
}): void {
  db.prepare(
    `INSERT OR IGNORE INTO email_inbound (key, account, from_email, kind, emails_json, subject, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(r.key, r.account, r.from, r.kind, JSON.stringify(r.emails), r.subject, r.detail);
}
