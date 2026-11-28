/**
 * Erkennt Ereignisse, ohne in fremde Tabellen zu schreiben:
 * - neue Zeilen in actions (Einladung gesendet/angenommen, Nachricht, E-Mail)
 * - Zustandswechsel in enrollments (geantwortet, abgemeldet, Sequenz beendet)
 */
import { db } from "../db.ts";
import { getState, setState, sqlToIso } from "./store.ts";
import type { IntegrationEvent, IntegrationEventType } from "../types.ts";

export const EVENT_LABELS: Record<IntegrationEventType, string> = {
  invite_sent: "Einladung gesendet",
  invite_accepted: "Einladung angenommen",
  message_sent: "LinkedIn-Nachricht gesendet",
  email_sent: "E-Mail gesendet",
  replied: "Hat geantwortet",
  unsubscribed: "Hat sich abgemeldet",
  sequence_finished: "Sequenz beendet",
};
export const EVENT_TYPES = Object.keys(EVENT_LABELS) as IntegrationEventType[];

interface ActionRow {
  id: number;
  type: string;
  contact_id: number | null;
  campaign_id: number | null;
  ok: number;
  detail: string | null;
  at: string;
}

/** Ordnet eine Zeile aus actions einem Ereignis zu (oder keinem). */
export function eventFromAction(a: ActionRow): IntegrationEventType | null {
  if (!a.ok || a.contact_id == null) return null;
  const detail = a.detail ?? "";
  switch (a.type) {
    case "invite":
      // "bereits vernetzt" / "bereits ausstehend" sind keine neuen Einladungen
      return /bereits/i.test(detail) ? null : "invite_sent";
    case "visit":
      // Der Schritt "Warten auf Annahme" wird als Besuch protokolliert, mit diesem Text bei Erfolg
      return /Einladung angenommen/i.test(detail) ? "invite_accepted" : null;
    case "message":
      return "message_sent";
    case "email":
      return "email_sent";
    default:
      // reply_detected wird über den Zustandswechsel in enrollments gemeldet (deckt auch E-Mail ab)
      return null;
  }
}

const STATE_EVENTS: Record<string, IntegrationEventType> = {
  replied: "replied",
  unsubscribed: "unsubscribed",
  done: "sequence_finished",
};

/**
 * Liefert alle neuen Ereignisse seit dem letzten Aufruf.
 * Beim allerersten Aufruf wird nur der aktuelle Stand gemerkt, damit nicht die ganze Historie verschickt wird.
 */
export function collectEvents(): IntegrationEvent[] {
  const events: IntegrationEvent[] = [];
  const firstRun = getState("lastActionId") == null;

  // ---- actions ----
  const lastId = Number(getState("lastActionId") ?? 0);
  if (firstRun) {
    const max = db.prepare("SELECT COALESCE(MAX(id), 0) AS m FROM actions").get() as { m: number };
    setState("lastActionId", String(max.m));
  } else {
    const rows = db
      .prepare("SELECT * FROM actions WHERE id > ? ORDER BY id LIMIT 1000")
      .all(lastId) as unknown as ActionRow[];
    for (const a of rows) {
      const type = eventFromAction(a);
      if (type) {
        events.push({
          type,
          occurredAt: sqlToIso(a.at),
          contactId: a.contact_id!,
          campaignId: a.campaign_id,
          detail: a.detail,
        });
      }
    }
    if (rows.length) setState("lastActionId", String(rows[rows.length - 1].id));
  }

  // ---- enrollments ----
  const current = db
    .prepare("SELECT id, contact_id, campaign_id, state, last_error FROM enrollments")
    .all() as { id: number; contact_id: number; campaign_id: number; state: string; last_error: string | null }[];
  const seen = new Map(
    (db.prepare("SELECT enrollment_id, state FROM integration_enrollment_seen").all() as {
      enrollment_id: number; state: string;
    }[]).map((r) => [r.enrollment_id, r.state]),
  );
  const upsert = db.prepare(
    `INSERT INTO integration_enrollment_seen (enrollment_id, state) VALUES (?, ?)
     ON CONFLICT(enrollment_id) DO UPDATE SET state = excluded.state`,
  );
  const now = new Date().toISOString();
  for (const e of current) {
    const before = seen.get(e.id);
    if (before === e.state) continue;
    upsert.run(e.id, e.state);
    // Neue Teilnahmen beim Erststart oder ohne bekannten Vorzustand nur merken,
    // außer sie stehen schon auf "geantwortet" o. Ä., nachdem das Modul lief.
    if (firstRun) continue;
    if (before === undefined && e.state === "active") continue;
    const type = STATE_EVENTS[e.state];
    if (!type) continue;
    const detail = e.last_error;
    events.push({
      type,
      occurredAt: now,
      contactId: e.contact_id,
      campaignId: e.campaign_id,
      detail,
      ...(type === "replied" ? { channel: /e-?mail/i.test(detail ?? "") ? "email" : "linkedin" } : {}),
    });
  }
  // gelöschte Teilnahmen aufräumen
  if (seen.size > current.length) {
    db.exec("DELETE FROM integration_enrollment_seen WHERE enrollment_id NOT IN (SELECT id FROM enrollments)");
  }
  return events;
}
