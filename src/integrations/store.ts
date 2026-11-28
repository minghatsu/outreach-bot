/**
 * Eigene Tabellen des Integrationsmoduls (Präfix integration_).
 * Die Tabellen actions, enrollments, contacts und campaigns werden hier nur gelesen.
 */
import { db } from "../db.ts";

db.exec(`
CREATE TABLE IF NOT EXISTS integration_webhooks (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'webhook',      -- webhook | hubspot
  url TEXT,                                  -- nur bei kind = webhook
  secret TEXT,                               -- webhook: HMAC-Schlüssel, hubspot: Private-App-Token
  events_json TEXT NOT NULL,                 -- ["replied", "invite_accepted", ...]
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS integration_deliveries (
  id INTEGER PRIMARY KEY,
  webhook_id INTEGER NOT NULL REFERENCES integration_webhooks(id) ON DELETE CASCADE,
  event TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',    -- pending | sent | failed
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_error TEXT,
  response_code INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  sent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_integration_deliveries_due ON integration_deliveries(status, next_attempt_at);

-- Letzter bekannter Zustand jeder Kampagnen-Teilnahme, um Wechsel (z. B. zu "replied") zu erkennen
CREATE TABLE IF NOT EXISTS integration_enrollment_seen (
  enrollment_id INTEGER PRIMARY KEY,
  state TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS integration_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

export function getState(key: string): string | null {
  const row = db.prepare("SELECT value FROM integration_state WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? null;
}

export function setState(key: string, value: string): void {
  db.prepare(
    "INSERT INTO integration_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, value);
}

export interface WebhookRow {
  id: number;
  name: string;
  kind: "webhook" | "hubspot";
  url: string | null;
  secret: string | null;
  events_json: string;
  active: number;
  created_at: string;
}

/** SQLite-Zeit ("YYYY-MM-DD HH:MM:SS", UTC) in ISO umwandeln. */
export function sqlToIso(s: string): string {
  return new Date(s.replace(" ", "T") + "Z").toISOString();
}

export function isoToSql(d: Date): string {
  return d.toISOString().slice(0, 19).replace("T", " ");
}
