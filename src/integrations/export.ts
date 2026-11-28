/** CSV-Export von Kontakten (mit Kampagnenstatus) und vom Aktionsprotokoll. */
import { db } from "../db.ts";

export interface ExportOptions {
  campaignId?: number;
  /** enrollments.state, z. B. replied; "none" = in keiner Kampagne */
  state?: string;
  /** nur Kontakte mit diesem Meilenstein */
  milestone?: "invited" | "accepted" | "replied";
  /** ";" (Standard, passt zu deutschem Excel) oder "," */
  delimiter?: ";" | ",";
}

const STATE_LABELS: Record<string, string> = {
  active: "läuft",
  replied: "geantwortet",
  done: "abgeschlossen",
  failed: "fehlgeschlagen",
  skipped: "übersprungen",
  unsubscribed: "abgemeldet",
};

/** Ein Feld für CSV aufbereiten; schützt Excel vor Formeln (=, +, -, @). */
export function csvCell(v: unknown, delimiter: string): string {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return s.includes(delimiter) || /["\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: unknown[][], delimiter = ";"): string {
  const lines = [header, ...rows].map((r) => r.map((v) => csvCell(v, delimiter)).join(delimiter));
  return "﻿" + lines.join("\r\n") + "\r\n";
}

/** SQLite-UTC-Zeit als lokale Zeit "TT.MM.JJJJ HH:MM" (liest Excel als Datum). */
export function localTime(s: string | null): string {
  if (!s) return "";
  const d = new Date(s.replace(" ", "T") + "Z");
  if (Number.isNaN(d.getTime())) return s;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

interface ContactExportRow {
  id: number;
  first_name: string;
  last_name: string;
  company: string;
  position: string;
  linkedin_url: string | null;
  email: string | null;
  created_at: string;
  campaign: string | null;
  state: string | null;
  step_index: number | null;
  last_error: string | null;
  invited_at: string | null;
  accepted_at: string | null;
  last_message_at: string | null;
  last_email_at: string | null;
  replied_at: string | null;
  last_action_at: string | null;
}

export function queryContacts(o: ExportOptions = {}): ContactExportRow[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (o.campaignId) { where.push("e.campaign_id = ?"); params.push(o.campaignId); }
  if (o.state === "none") where.push("e.id IS NULL");
  else if (o.state) { where.push("e.state = ?"); params.push(o.state); }

  // Aktionen dieser Teilnahme; bei Kontakten ohne Kampagne alle Aktionen des Kontakts
  const scope = "a.contact_id = c.id AND (e.campaign_id IS NULL OR a.campaign_id = e.campaign_id) AND a.ok = 1";
  const sql = `
    SELECT * FROM (
      SELECT c.id, c.first_name, c.last_name, c.company, c.position, c.linkedin_url, c.email, c.created_at,
        k.name AS campaign, e.state, e.step_index, e.last_error,
        (SELECT MIN(a.at) FROM actions a WHERE ${scope} AND a.type = 'invite' AND COALESCE(a.detail,'') NOT LIKE '%bereits%') AS invited_at,
        (SELECT MIN(a.at) FROM actions a WHERE ${scope} AND a.type = 'visit' AND a.detail LIKE '%Einladung angenommen%') AS accepted_at,
        (SELECT MAX(a.at) FROM actions a WHERE ${scope} AND a.type = 'message') AS last_message_at,
        (SELECT MAX(a.at) FROM actions a WHERE ${scope} AND a.type = 'email') AS last_email_at,
        (SELECT MIN(a.at) FROM actions a WHERE ${scope} AND a.type = 'reply_detected') AS replied_at,
        (SELECT MAX(a.at) FROM actions a WHERE a.contact_id = c.id AND (e.campaign_id IS NULL OR a.campaign_id = e.campaign_id)) AS last_action_at
      FROM contacts c
      LEFT JOIN enrollments e ON e.contact_id = c.id
      LEFT JOIN campaigns k ON k.id = e.campaign_id
      ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ) t
    ${o.milestone === "invited" ? "WHERE invited_at IS NOT NULL OR accepted_at IS NOT NULL" : ""}
    ${o.milestone === "accepted" ? "WHERE accepted_at IS NOT NULL" : ""}
    ${o.milestone === "replied" ? "WHERE replied_at IS NOT NULL OR state IN ('replied', 'unsubscribed')" : ""}
    ORDER BY id, campaign`;
  return db.prepare(sql).all(...params) as unknown as ContactExportRow[];
}

export const CONTACT_HEADER = [
  "Vorname", "Nachname", "Firma", "Position", "LinkedIn", "E-Mail", "Kampagne", "Status",
  "Schritt", "Einladung gesendet", "Angenommen", "Letzte LinkedIn-Nachricht", "Letzte E-Mail",
  "Geantwortet", "Letzte Aktion", "Hinweis", "Angelegt",
];

export function contactsCsv(o: ExportOptions = {}): { csv: string; count: number } {
  const rows = queryContacts(o);
  const data = rows.map((r) => {
    const replied = r.replied_at
      ? localTime(r.replied_at)
      : r.state === "replied" || r.state === "unsubscribed" ? "ja" : "";
    return [
      r.first_name, r.last_name, r.company, r.position, r.linkedin_url, r.email,
      r.campaign ?? "", r.state ? STATE_LABELS[r.state] ?? r.state : "in keiner Kampagne",
      r.step_index == null ? "" : r.step_index + 1,
      localTime(r.invited_at), localTime(r.accepted_at), localTime(r.last_message_at),
      localTime(r.last_email_at), replied, localTime(r.last_action_at), r.last_error ?? "",
      localTime(r.created_at),
    ];
  });
  return { csv: toCsv(CONTACT_HEADER, data, o.delimiter ?? ";"), count: rows.length };
}

const ACTION_LABELS: Record<string, string> = {
  visit: "Profilbesuch",
  invite: "Einladung",
  message: "LinkedIn-Nachricht",
  email: "E-Mail",
  reply_detected: "Antwort erkannt",
};

export function actionsCsv(o: { campaignId?: number; days?: number; delimiter?: ";" | "," } = {}): { csv: string; count: number } {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (o.campaignId) { where.push("a.campaign_id = ?"); params.push(o.campaignId); }
  if (o.days && o.days >= 1) { where.push("a.at >= datetime('now', ?)"); params.push(`-${Math.floor(o.days)} days`); }
  const rows = db.prepare(
    `SELECT a.at, a.type, a.ok, a.detail, c.first_name, c.last_name, c.company, c.linkedin_url, c.email, k.name AS campaign
     FROM actions a LEFT JOIN contacts c ON c.id = a.contact_id LEFT JOIN campaigns k ON k.id = a.campaign_id
     ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY a.id`,
  ).all(...params) as Record<string, string | number | null>[];
  const data = rows.map((r) => [
    localTime(r.at as string), ACTION_LABELS[r.type as string] ?? r.type, r.ok ? "ok" : "Fehler", r.detail,
    r.first_name, r.last_name, r.company, r.linkedin_url, r.email, r.campaign,
  ]);
  const header = ["Zeit", "Aktion", "Ergebnis", "Details", "Vorname", "Nachname", "Firma", "LinkedIn", "E-Mail", "Kampagne"];
  return { csv: toCsv(header, data, o.delimiter ?? ";"), count: rows.length };
}
