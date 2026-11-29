import express from "express";
import { db, getSetting } from "../db.ts";
import { dailyQuota, getLimits, isWorkingTime, usage } from "../limits.ts";
import { isPaused } from "../engine.ts";
import type { ActionType } from "../types.ts";
import { APP_VERSION } from "../version.ts";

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

export const mobileRouter = express.Router();

const wrap =
  (fn: (req: express.Request) => unknown) =>
  (req: express.Request, res: express.Response) => {
    try {
      res.json(fn(req) ?? { ok: true });
    } catch (e) {
      res.status(400).json({ error: (e as Error).message });
    }
  };

mobileRouter.get("/overview", wrap(() => {
  const cfg = getLimits();
  const types: ActionType[] = ["visit", "invite", "message", "email"];
  return {
    pause: isPaused(),
    workingNow: isWorkingTime(cfg),
    workingHours: cfg.workingHours,
    linkedinName: getSetting("linkedinName", ""),
    version: APP_VERSION,
    usage: Object.fromEntries(types.map((t) => [t, { today: usage(t).today, quota: dailyQuota(cfg, t) }])),
    replies: db.prepare(
      `SELECT e.id, e.state, e.step_started_at AS at, e.campaign_id, k.name AS campaign,
              c.id AS contact_id, c.first_name, c.last_name, c.position, c.company, c.linkedin_url, c.email,
              h.at AS handled_at
       FROM enrollments e
       JOIN contacts c ON c.id = e.contact_id
       JOIN campaigns k ON k.id = e.campaign_id
       LEFT JOIN reply_handled h ON h.enrollment_id = e.id
       WHERE e.state = 'replied'
       ORDER BY e.step_started_at DESC LIMIT 200`).all(),
    campaigns: db.prepare(
      `SELECT k.id, k.name, k.active, k.steps_json,
              COUNT(e.id) AS enrolled,
              SUM(e.state = 'active') AS running,
              SUM(e.state = 'replied') AS replied,
              SUM(e.state = 'done') AS done,
              SUM(e.state = 'failed') AS failed
       FROM campaigns k LEFT JOIN enrollments e ON e.campaign_id = k.id
       GROUP BY k.id ORDER BY k.active DESC, k.id DESC`).all(),
    recent: db.prepare(
      `SELECT a.at, a.type, a.ok, c.first_name, c.last_name FROM actions a
       LEFT JOIN contacts c ON c.id = a.contact_id ORDER BY a.at DESC, a.id DESC LIMIT 12`).all(),
  };
}));

/** Antwort als erledigt markieren (oder mit done=false zurückholen). */
mobileRouter.post("/replies/:id/handled", wrap((req) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new Error("Ungültige ID");
  if (req.body?.done === false) {
    db.prepare("DELETE FROM reply_handled WHERE enrollment_id = ?").run(id);
  } else {
    const ok = db.prepare("SELECT 1 FROM enrollments WHERE id = ? AND state = 'replied'").get(id);
    if (!ok) throw new Error("Antwort nicht gefunden");
    db.prepare("INSERT OR IGNORE INTO reply_handled (enrollment_id) VALUES (?)").run(id);
  }
  return { ok: true };
}));
