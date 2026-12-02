import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { applyPendingRestore } from "./backup/restore-pending.ts";
import { accountKey, currentAccountId } from "./scope.ts";

export const DATA_DIR = path.resolve(process.env.DATA_DIR ?? "data");
mkdirSync(DATA_DIR, { recursive: true });
// Vorbereitete Wiederherstellung aus der Sicherung einspielen, bevor die Datenbank geöffnet wird
applyPendingRestore(DATA_DIR);

export const db = new DatabaseSync(path.join(DATA_DIR, "outreach.db"));

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 250; -- kurz: das Warten blockiert sonst die ganze Oberfläche; der Planer wiederholt selbst
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY,
  first_name TEXT NOT NULL DEFAULT '',
  last_name TEXT NOT NULL DEFAULT '',
  company TEXT NOT NULL DEFAULT '',
  position TEXT NOT NULL DEFAULT '',
  linkedin_url TEXT UNIQUE,
  email TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Kontakte ohne LinkedIn-Profil werden über die E-Mail-Adresse dedupliziert
CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_email_only
  ON contacts(lower(email)) WHERE linkedin_url IS NULL AND email IS NOT NULL;

CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  steps_json TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Ein Kontakt in einer Kampagne
CREATE TABLE IF NOT EXISTS enrollments (
  id INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  step_index INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'active', -- active | replied | done | failed | unsubscribed
  next_run_at TEXT NOT NULL DEFAULT (datetime('now')),
  step_started_at TEXT NOT NULL DEFAULT (datetime('now')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  UNIQUE (campaign_id, contact_id)
);

-- Protokoll aller ausgeführten Aktionen; Grundlage für die Limits
CREATE TABLE IF NOT EXISTS actions (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL,
  contact_id INTEGER,
  campaign_id INTEGER,
  ok INTEGER NOT NULL,
  detail TEXT,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_actions_type_at ON actions(type, at);

CREATE TABLE IF NOT EXISTS unsubscribes (
  email TEXT PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);
// Zusatzfelder der Kontaktkarte (wie bei Waalaxy)
for (const col of ["phone", "region", "headline", "birthday", "gender", "custom_json", "tags", "enriched_at"]) {
  try { db.exec(`ALTER TABLE contacts ADD COLUMN ${col} TEXT NOT NULL DEFAULT ''`); } catch { /* Spalte gibt es schon */ }
}
// Herkunft und Vorgeschichte (z. B. aus Waalaxy): verhindert Doppelansprache
for (const col of ["avatar_url", "status", "connection", "invited_at", "connected_at", "messaged_at", "replied_at", "source"]) {
  try { db.exec(`ALTER TABLE contacts ADD COLUMN ${col} TEXT NOT NULL DEFAULT ''`); } catch { /* Spalte gibt es schon */ }
}
try { db.exec("ALTER TABLE contacts ADD COLUMN do_not_contact INTEGER NOT NULL DEFAULT 0"); } catch { /* Spalte gibt es schon */ }
try { db.exec("ALTER TABLE enrollments ADD COLUMN variant TEXT NOT NULL DEFAULT ''"); } catch { /* Spalte gibt es schon */ }
try { db.exec("ALTER TABLE contacts ADD COLUMN enrich_tries INTEGER NOT NULL DEFAULT 0"); } catch { /* Spalte gibt es schon */ }
// Kontaktpflege: seit wann ein Kontakt als veraltet markiert ist und warum (inaktiv | profil)
for (const col of ["stale_at", "stale_why"]) {
  try { db.exec(`ALTER TABLE contacts ADD COLUMN ${col} TEXT NOT NULL DEFAULT ''`); } catch { /* Spalte gibt es schon */ }
}

// Mehrere LinkedIn-Konten und Team: alles Bestehende gehört zum Hauptkonto (Nr. 1)
db.exec(`
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT OR IGNORE INTO accounts (id, name) VALUES (1, 'Hauptkonto');
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role TEXT NOT NULL,           -- admin | member | viewer (der Inhaber ist der PC bzw. das Handy-Passwort)
  salt TEXT NOT NULL,
  hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS user_accounts (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, account_id)
);
`);
for (const t of ["contacts", "campaigns", "actions"]) {
  try { db.exec(`ALTER TABLE ${t} ADD COLUMN account_id INTEGER NOT NULL DEFAULT 1`); } catch { /* Spalte gibt es schon */ }
}
db.exec(`
CREATE INDEX IF NOT EXISTS idx_actions_account ON actions(account_id, type, at);
CREATE INDEX IF NOT EXISTS idx_contacts_account ON contacts(account_id);
-- Suche nach E-Mail (Import, Abgleich): ohne diesen Index wird bei großen Listen jede Zeile gegen alle Kontakte geprüft
CREATE INDEX IF NOT EXISTS idx_contacts_email_lower ON contacts(lower(email), account_id);
CREATE INDEX IF NOT EXISTS idx_actions_contact ON actions(contact_id);
CREATE INDEX IF NOT EXISTS idx_enroll_state ON enrollments(campaign_id, state);
CREATE INDEX IF NOT EXISTS idx_enroll_contact ON enrollments(contact_id);
CREATE INDEX IF NOT EXISTS idx_enroll_due ON enrollments(state, next_run_at);
CREATE INDEX IF NOT EXISTS idx_campaigns_account ON campaigns(account_id);
`);

// Notizen je Kontakt und eigene Nachrichtenvorlagen, je LinkedIn-Konto getrennt (account_id wie oben)
db.exec(`
CREATE TABLE IF NOT EXISTS contact_notes (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL DEFAULT 1,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  edited INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_contact_notes_contact ON contact_notes(contact_id, created_at);
CREATE INDEX IF NOT EXISTS idx_contact_notes_account ON contact_notes(account_id);
CREATE TABLE IF NOT EXISTS message_templates (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL DEFAULT 1,
  name TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_message_templates_name ON message_templates(account_id, lower(name));
`);

/**
 * Korrektur (Echtlauf 1.12.): Früher galt „nicht in den ersten Treffern der Liste“ fälschlich als zurückgezogen.
 * Solche Einladungen wieder als offen führen und die Fehlmeldung aus der Zählung nehmen.
 */
export function fixFalseWithdrawals(): number {
  const bad = "FROM actions WHERE type = 'withdraw' AND ok = 1 AND detail = 'Einladung nicht mehr in der Liste'";
  const r = db.prepare(`UPDATE contacts SET connection = 'pending' WHERE connection = 'withdrawn' AND id IN (SELECT contact_id ${bad})`).run();
  db.exec("UPDATE actions SET type = 'withdraw_gone' WHERE type = 'withdraw' AND ok = 1 AND detail = 'Einladung nicht mehr in der Liste'");
  return Number(r.changes);
}
try { fixFalseWithdrawals(); } catch { /* Tabelle gesperrt */ }

export function getSetting<T>(key: string, fallback: T): T {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  return row ? (JSON.parse(row.value) as T) : fallback;
}

export function setSetting(key: string, value: unknown): void {
  db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, JSON.stringify(value));
}

/** Einstellung des aktuellen LinkedIn-Kontos (Hauptkonto: alter Schlüssel). */
export function getAccountSetting<T>(key: string, fallback: T): T {
  return getSetting(accountKey(key), fallback);
}
export function setAccountSetting(key: string, value: unknown): void {
  setSetting(accountKey(key), value);
}

export function logAction(
  type: string,
  ok: boolean,
  detail: string | null,
  contactId?: number,
  campaignId?: number,
): void {
  db.prepare(
    "INSERT INTO actions (type, ok, detail, contact_id, campaign_id, account_id) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(type, ok ? 1 : 0, detail, contactId ?? null, campaignId ?? null, currentAccountId());
}
