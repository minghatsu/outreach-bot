import { totalUnread } from "../inbox/routes.ts";
import express from "express";
import { db, getAccountSetting } from "../db.ts";
import { currentAccountId } from "../scope.ts";
import { dailyQuota, getLimits, isWorkingTime, usage } from "../limits.ts";
import { guardStatus } from "../protection.ts";
import { abStats } from "../sequences.ts";
import { isPaused } from "../engine.ts";
import type { ActionType } from "../types.ts";
import { onNewInbound } from "../events.ts";
import { NEUTRAL_HINT, NEUTRAL_TITLE, channelWanted, previewOn } from "../notify.ts";
import { APP_VERSION } from "../version.ts";
import { klartext } from "../texte.ts";

/**
 * Daten für die Handy-Oberfläche (public/m/). Eine Anfrage liefert alles,
 * was die App beim Öffnen braucht, damit sie auch über langsames Mobilnetz schnell ist.
 */
db.exec(`
CREATE TABLE IF NOT EXISTS reply_handled (
  enrollment_id INTEGER PRIMARY KEY REFERENCES enrollments(id) ON DELETE CASCADE,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

/** Bedingungen und A/B-Stand je Kampagne für die Handy-Ansicht. */
function withAb<T extends { id: number; steps_json: string }>(k: T) {
  let steps: { type: string }[] = [];
  try { steps = JSON.parse(k.steps_json); } catch { /* defekte Sequenz: ohne Zusatzinfo */ }
  const ab = abStats(k.id);
  return { ...k, conditions: steps.filter((x) => x.type === "if").length, ab: ab ? { winner: ab.winner, a: ab.a, b: ab.b, minSample: ab.minSample, metric: ab.metric } : null };
}

export const mobileRouter = express.Router();

const wrap =
  (fn: (req: express.Request) => unknown) =>
  (req: express.Request, res: express.Response) => {
    try {
      res.json(fn(req) ?? { ok: true });
    } catch (e) {
      res.status(400).json({ error: klartext(e) });
    }
  };

mobileRouter.get("/overview", wrap(() => {
  const cfg = getLimits();
  const types: ActionType[] = ["visit", "invite", "message", "email", "follow", "like", "endorse", "react"];
  return {
    pause: isPaused(),
    guard: guardStatus(),
    workingNow: isWorkingTime(cfg),
    workingHours: cfg.workingHours,
    linkedinName: getAccountSetting("linkedinName", ""),
    version: APP_VERSION,
    usage: Object.fromEntries(types.map((t) => [t, { today: usage(t, new Date(), cfg).today, quota: dailyQuota(cfg, t) }])),
    replies: db.prepare(
      `SELECT e.id, e.state, e.step_started_at AS at, e.campaign_id, k.name AS campaign,
              c.id AS contact_id, c.first_name, c.last_name, c.position, c.company, c.linkedin_url, c.email,
              h.at AS handled_at
       FROM enrollments e
       JOIN contacts c ON c.id = e.contact_id
       JOIN campaigns k ON k.id = e.campaign_id
       LEFT JOIN reply_handled h ON h.enrollment_id = e.id
       WHERE e.state = 'replied' AND k.account_id = ?
       ORDER BY e.step_started_at DESC LIMIT 200`).all(currentAccountId()),
    campaigns: (db.prepare(
      `SELECT k.id, k.name, k.active, k.steps_json,
              COUNT(e.id) AS enrolled,
              SUM(e.state = 'active') AS running,
              SUM(e.state = 'replied') AS replied,
              SUM(e.state = 'done') AS done,
              SUM(e.state = 'failed') AS failed
       FROM campaigns k LEFT JOIN enrollments e ON e.campaign_id = k.id
       WHERE k.account_id = ?
       GROUP BY k.id ORDER BY k.active DESC, k.id DESC`).all(currentAccountId()) as { id: number; steps_json: string }[]).map(withAb),
    recent: db.prepare(
      `SELECT a.at, a.type, a.ok, c.first_name, c.last_name FROM actions a
       LEFT JOIN contacts c ON c.id = a.contact_id WHERE a.account_id = ? ORDER BY a.at DESC, a.id DESC LIMIT 12`).all(currentAccountId()),
  };
}));

/** Antwort als erledigt markieren (oder mit done=false zurückholen). */
mobileRouter.post("/replies/:id/handled", wrap((req) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new Error("Diese Antwort gibt es nicht. Bitte lade die Liste neu.");
  if (req.body?.done === false) {
    db.prepare("DELETE FROM reply_handled WHERE enrollment_id IN (SELECT e.id FROM enrollments e JOIN campaigns k ON k.id = e.campaign_id WHERE e.id = ? AND k.account_id = ?)").run(id, currentAccountId());
  } else {
    const ok = db.prepare("SELECT 1 FROM enrollments e JOIN campaigns k ON k.id = e.campaign_id WHERE e.id = ? AND e.state = 'replied' AND k.account_id = ?").get(id, currentAccountId());
    if (!ok) throw new Error("Diese Antwort gibt es nicht mehr. Bitte lade die Liste neu.");
    db.prepare("INSERT OR IGNORE INTO reply_handled (enrollment_id) VALUES (?)").run(id);
  }
  return { ok: true };
}));

/**
 * Für die Android-App: neue eingegangene Nachrichten seit der zuletzt gemeldeten Nummer.
 * Ohne `after` kommt nur die aktuelle Nummer zurück (kein Schwall alter Meldungen beim ersten Mal).
 * Newsletter (bulk ohne Kontakt) und archivierte Unterhaltungen zählen nicht.
 */
/** offene wait-Anfragen gleichzeitig (Schutz gegen Dauerlast); darüber antwortet der Server sofort */
let waiting = 0;
mobileRouter.get("/notify", async (req, res) => {
  try {
    let body = notifyBody(req); // erst im eigenen Konto lesen, dann warten
    // wait=1: die App hält die Leitung offen, bis eine Nachricht kommt (höchstens 55 s), statt nur alle 15 Minuten zu fragen
    if (req.query.wait === "1" && body.total === 0 && waiting < 10) {
      waiting++;
      await new Promise<void>((done) => {
        const stop = onNewInbound((e) => { if (channelWanted(e)) fertig(); });
        const t = setTimeout(() => fertig(), 55000);
        function fertig() { clearTimeout(t); stop(); req.off("close", fertig); done(); }
        req.on("close", fertig);
      }).finally(() => { waiting--; });
      if (res.destroyed) return;
      body = notifyBody(req);
    }
    res.json({ ...body, unread: await totalUnread() });
  } catch (e) {
    res.status(400).json({ error: klartext(e) });
  }
});
function notifyBody(req: express.Request) {
  const latest = Number((db.prepare("SELECT COALESCE(MAX(m.id), 0) AS n FROM inbox_messages m JOIN inbox_conversations c ON c.id = m.conversation_id WHERE c.account_id = ?").get(currentAccountId()) as { n: number }).n);
  const after = Number(req.query.after);
  // Nummer größer als der aktuelle Stand (z. B. nach dem Wechsel auf ein Konto mit weniger Nachrichten): neu beginnen
  if (!Number.isInteger(after) || after < 0 || after > latest) return { latest, items: [], total: 0 };
  const rows = (db.prepare(
    `SELECT m.id, c.id AS conversation_id, c.channel, c.account, m.body,
            COALESCE(NULLIF(trim(k.first_name || ' ' || k.last_name), ''), c.counterpart_name, c.counterpart_address, 'Unbekannt') AS name
     FROM inbox_messages m
     JOIN inbox_conversations c ON c.id = m.conversation_id
     LEFT JOIN contacts k ON k.id = c.contact_id
     WHERE m.id > ? AND c.account_id = ? AND m.direction = 'in' AND c.archived = 0 AND (c.bulk = 0 OR c.contact_id IS NOT NULL)
     ORDER BY m.id DESC`).all(after, currentAccountId()) as { id: number; conversation_id: number; channel: "email" | "linkedin"; account: string | null; body: string; name: string }[]).filter((r) => channelWanted(r));
  // Vorschau aus: die App bekommt nur Anzahl und neutrale Texte, nie Name oder Nachrichtentext
  if (!previewOn()) {
    if (!rows.length) return { latest, total: 0, items: [] };
    // Die App setzt den Titel aus „name“ (eine Nachricht) bzw. aus der Anzahl und den Namen (mehrere)
    const first = { id: rows[0].id, conversation_id: rows[0].conversation_id, channel: rows[0].channel };
    const item = rows.length === 1 ? { ...first, name: NEUTRAL_TITLE, text: NEUTRAL_HINT } : { ...first, name: NEUTRAL_HINT, text: "" };
    return { latest, total: rows.length, items: [item] };
  }
  return {
    latest,
    total: rows.length,
    items: rows.slice(0, 5).map((r) => ({ id: r.id, conversation_id: r.conversation_id, channel: r.channel, name: r.name, text: r.body.replace(/\s+/g, " ").trim().slice(0, 140) })),
  };
};
