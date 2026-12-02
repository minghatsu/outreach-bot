import express from "express";
import { db } from "../db.ts";
import { currentAccountId } from "../scope.ts";
import { byNewest, noteHistory, type HistoryItem } from "../notes.ts";
import type { Step } from "../types.ts";
import { klartext } from "../texte.ts";

/**
 * Auswertungen (Übersicht und Kampagnen-Detail) und die Warteschlange der geplanten Aktionen.
 * Nur lesend. Schutz gegen fremde Webseiten übernimmt localOnly aus src/security.ts.
 */
export const insightsRouter = express.Router();

const wrap =
  (fn: (req: express.Request) => unknown) =>
  async (req: express.Request, res: express.Response) => {
    try { res.json((await fn(req)) ?? { ok: true }); }
    catch (e) { res.status(400).json({ error: klartext(e) }); }
  };

const TYPES = ["visit", "invite", "message", "email"] as const;
type T = (typeof TYPES)[number];

const toInt = (v: unknown, def: number, min: number, max: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

/** Kennzahlen für einen Zeitraum, optional nur für eine Kampagne. */
export function insights(days: number, campaignId?: number) {
  const scope = (campaignId ? "AND a.campaign_id = ? " : "") + `AND a.account_id = ${currentAccountId()}`;
  const args = (...a: unknown[]) => (campaignId ? [...a, campaignId] : a) as (string | number)[];
  const since = `-${days - 1} days`;

  // gesendete Aktionen pro Tag (Ortszeit) und Art; ok=1 heißt: wirklich ausgeführt und gezählt
  const rows = db.prepare(
    `SELECT date(a.at, 'localtime') AS day, a.type, COUNT(*) AS n FROM actions a
     WHERE a.ok = 1 AND a.type IN ('visit','invite','message','email')
       AND date(a.at, 'localtime') >= date('now', 'localtime', ?) ${scope}
     GROUP BY day, a.type`).all(...args(since)) as { day: string; type: T; n: number }[];

  const daily: ({ day: string } & Record<T, number>)[] = [];
  const index = new Map<string, number>();
  const today = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    index.set(key, daily.length);
    daily.push({ day: key, visit: 0, invite: 0, message: 0, email: 0 });
  }
  const sent: Record<T, number> = { visit: 0, invite: 0, message: 0, email: 0 };
  for (const r of rows) {
    sent[r.type] += r.n;
    const i = index.get(r.day);
    if (i !== undefined) daily[i][r.type] += r.n;
  }

  // Annahmequote: wie viele eingeladene Personen haben angenommen (je Person einmal gezählt)
  const distinct = (where: string) => (db.prepare(
    `SELECT COUNT(DISTINCT a.contact_id) AS n FROM actions a
     WHERE a.ok = 1 AND a.contact_id IS NOT NULL AND date(a.at, 'localtime') >= date('now', 'localtime', ?) AND ${where} ${scope}`,
  ).get(...args(since)) as { n: number }).n;
  const invited = distinct("a.type = 'invite'");
  const accepted = distinct("a.type = 'visit' AND a.detail LIKE '%Einladung angenommen%'");
  const messaged = distinct("a.type IN ('message','email')");
  const replied = distinct("a.type = 'reply_detected'");

  return {
    days, sent, daily,
    invited, accepted, acceptRate: invited ? accepted / invited : 0,
    messaged, replied, replyRate: messaged ? Math.min(1, replied / messaged) : 0,
  };
}

insightsRouter.get("/api/insights", wrap((req) => {
  const days = toInt(req.query.days, 30, 7, 90);
  const campaign = req.query.campaign ? toInt(req.query.campaign, 0, 1, Number.MAX_SAFE_INTEGER) : undefined;
  return insights(days, campaign);
}));

const CHANNEL: Record<string, "linkedin" | "email" | null> = {
  visit: "linkedin", invite: "linkedin", wait_accept: "linkedin", message: "linkedin", email: "email", wait: null,
};

/** Geplante Aktionen: aktive Kontakte in laufenden Kampagnen, nach Zeitpunkt sortiert. */
export function queue(limit: number) {
  const rows = db.prepare(
    `SELECT e.id, e.campaign_id, e.step_index, e.next_run_at, e.attempts, e.last_error,
            c.id AS contact_id, c.first_name, c.last_name, c.company, k.name AS campaign_name, k.steps_json
     FROM enrollments e JOIN contacts c ON c.id = e.contact_id JOIN campaigns k ON k.id = e.campaign_id
     WHERE e.state = 'active' AND k.active = 1 AND k.account_id = ?
     ORDER BY e.next_run_at, e.id`).all(currentAccountId()) as {
      id: number; campaign_id: number; step_index: number; next_run_at: string; attempts: number; last_error: string | null;
      contact_id: number; first_name: string; last_name: string; company: string; campaign_name: string; steps_json: string;
    }[];
  const steps = new Map<number, Step[]>();
  const counts = { linkedin: 0, email: 0 };
  const items = [];
  for (const r of rows) {
    if (!steps.has(r.campaign_id)) {
      try { steps.set(r.campaign_id, JSON.parse(r.steps_json)); } catch { steps.set(r.campaign_id, []); }
    }
    const step = steps.get(r.campaign_id)![r.step_index];
    // ein Warte-Schritt ist keine Aktion; die nächste Aktion kommt erst danach
    const type = step?.type === "wait" ? steps.get(r.campaign_id)![r.step_index + 1]?.type : step?.type;
    const ch = type ? CHANNEL[type] : null;
    if (!ch) continue;
    counts[ch]++;
    if (items.length < limit) {
      items.push({
        id: r.id, campaign_id: r.campaign_id, campaign_name: r.campaign_name, contact_id: r.contact_id,
        first_name: r.first_name, last_name: r.last_name, company: r.company,
        type, channel: ch, next_run_at: r.next_run_at, attempts: r.attempts, last_error: r.last_error,
      });
    }
  }
  return { counts, items };
}

insightsRouter.get("/api/queue", wrap((req) => queue(toInt(req.query.limit, 300, 1, 2000))));

/** Verlauf eines Kontakts für das Seitenpanel: alle Aktionen und Notizen, neueste zuerst. */
export function contactHistory(contactId: number) {
  const actions = db.prepare(
    `SELECT a.id, a.type, a.ok, a.detail, a.at, k.name AS campaign_name
     FROM actions a LEFT JOIN campaigns k ON k.id = a.campaign_id
     WHERE a.contact_id = ? AND a.account_id = ? ORDER BY a.at DESC, a.id DESC LIMIT 200`).all(contactId, currentAccountId()) as unknown as HistoryItem[];
  return [...actions, ...noteHistory(contactId, 200)].sort(byNewest).slice(0, 200);
}

insightsRouter.get("/api/contacts/:id/history", wrap((req) =>
  contactHistory(toInt(req.params.id, 0, 1, Number.MAX_SAFE_INTEGER))));
