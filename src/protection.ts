/**
 * Kontoschutz: bremst Einladungen bei schlechter Annahmequote, hält offene Einladungen niedrig,
 * zählt Notizen und erklärt in Klartext, warum der Planer gerade nichts tut.
 */
import express from "express";
import { db, getAccountSetting, setAccountSetting } from "./db.ts";
import { currentAccountId } from "./scope.ts";
import { lastWake } from "./sleepwatch.ts";
import { getLimits, isWorkingTime, limitDayStart, toSqlUtc, usage, dailyQuota } from "./limits.ts";
import { isPaused, loopInfo } from "./engine.ts";
import { guardNotes } from "./watchdog.ts";
import type { Contact } from "./types.ts";
import { klartext } from "./texte.ts";

const DAY = 24 * 3600 * 1000;

export interface ProtectionConfig {
  /** Ab dieser Annahmequote (0..1) wird gebremst. */
  minAcceptRate: number;
  /** So viele Einladungen müssen mindestens ausgewertet sein, bevor die Quote zählt. */
  minSample: number;
  /** Offene Einladungen nach so vielen Tagen zurückziehen. */
  withdrawAfterDays: number;
  /** Mehr offene Einladungen werden nie erreicht (LinkedIn erlaubt ca. 500 ausstehende). */
  maxOpenInvites: number;
  /** Notizen pro Monat (0 = unbegrenzt, Gratis-Konten dürfen nur 5). */
  noteMonthlyLimit: number;
  /** Höchstens so viele Einladungen pro Tag zurückziehen. */
  withdrawPerDay: number;
}

export const DEFAULT_PROTECTION: ProtectionConfig = {
  minAcceptRate: 0.25,
  minSample: 20,
  withdrawAfterDays: 14,
  maxOpenInvites: 450,
  noteMonthlyLimit: 0,
  withdrawPerDay: 5,
};

export function getProtection(): ProtectionConfig {
  return { ...DEFAULT_PROTECTION, ...getAccountSetting<Partial<ProtectionConfig>>("protection", {}) };
}

/** Zeitpunkt aus SQLite ("YYYY-MM-DD HH:MM:SS", UTC) oder ISO-Text; null wenn nicht lesbar. */
export function parseTime(s: string | null | undefined): number | null {
  if (!s) return null;
  const t = Date.parse(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(s) ? s.replace(" ", "T") + "Z" : s);
  return Number.isFinite(t) ? t : null;
}

/** Annahmequote der letzten 30 Tage. Einladungen der letzten 3 Tage zählen noch nicht (zu früh). */
export function acceptance(now = new Date()) {
  const from = toSqlUtc(new Date(now.getTime() - 30 * DAY));
  const to = toSqlUtc(new Date(now.getTime() - 3 * DAY));
  const row = db.prepare(
    `WITH inv AS (
       SELECT DISTINCT contact_id FROM actions
       WHERE type = 'invite' AND ok = 1 AND contact_id IS NOT NULL AND account_id = ?
         AND COALESCE(detail, '') NOT LIKE '%bereits%' AND at >= ? AND at <= ?)
     SELECT COUNT(*) AS sample,
            SUM(EXISTS (SELECT 1 FROM actions a WHERE a.contact_id = inv.contact_id AND a.ok = 1
                        AND a.detail LIKE '%Einladung angenommen%')) AS accepted
     FROM inv`).get(currentAccountId(), from, to) as { sample: number; accepted: number | null };
  const accepted = row.accepted ?? 0;
  return { sample: row.sample, accepted, rate: row.sample ? accepted / row.sample : null };
}

const cache = new Map<number, { at: number; factor: number }>();
export function resetProtectionCache() { cache.clear(); }

/** Faktor für das Einladungslimit: 1 = normal, 0.5 oder 0.25 = gebremst. */
export function inviteFactor(now = new Date()): number {
  const hit = cache.get(currentAccountId());
  if (hit && Date.now() - hit.at < 30_000) return hit.factor;
  const cfg = getProtection();
  const a = acceptance(now);
  let factor = 1;
  if (a.rate !== null && a.sample >= cfg.minSample) {
    if (a.rate < cfg.minAcceptRate / 2) factor = 0.25;
    else if (a.rate < cfg.minAcceptRate) factor = 0.5;
  }
  cache.set(currentAccountId(), { at: Date.now(), factor });
  return factor;
}

export function openInvites(): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM contacts WHERE connection = 'pending' AND account_id = ?").get(currentAccountId()) as { n: number }).n;
}

export function openInviteCapReached(): boolean {
  return openInvites() >= getProtection().maxOpenInvites;
}

export function notesThisMonth(now = new Date()): number {
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  return (db.prepare(
    "SELECT COUNT(*) AS n FROM actions WHERE type = 'invite' AND ok = 1 AND detail LIKE 'mit Notiz%' AND at >= ? AND account_id = ?",
  ).get(toSqlUtc(start), currentAccountId()) as { n: number }).n;
}

export function noteAllowed(now = new Date()): boolean {
  const lim = getProtection().noteMonthlyLimit;
  return lim <= 0 || notesThisMonth(now) < lim;
}

/** Offene Einladungen, die älter als die Frist sind (älteste zuerst). Nicht lesbare Daten werden nie angefasst. */
export function withdrawCandidates(now = new Date()): Contact[] {
  const cfg = getProtection();
  const limit = now.getTime() - cfg.withdrawAfterDays * DAY;
  const rows = db.prepare(
    `SELECT * FROM contacts k WHERE k.account_id = ${currentAccountId()} AND k.connection = 'pending' AND k.linkedin_url IS NOT NULL AND k.invited_at != ''
       AND (SELECT COUNT(*) FROM actions a WHERE a.type = 'withdraw' AND a.ok = 0 AND a.contact_id = k.id) < 3`,
  ).all() as unknown as (Contact & { invited_at: string })[];
  return rows
    .map((c) => ({ c, t: parseTime(c.invited_at) }))
    .filter((x): x is { c: Contact & { invited_at: string }; t: number } => x.t !== null && x.t <= limit)
    .sort((a, b) => a.t - b.t)
    .map((x) => x.c);
}

export function withdrawnToday(now = new Date()): number {
  const start = limitDayStart(getLimits(), now);
  return (db.prepare("SELECT COUNT(*) AS n FROM actions WHERE type = 'withdraw' AND ok = 1 AND at >= ? AND account_id = ?")
    .get(toSqlUtc(start), currentAccountId()) as { n: number }).n;
}

/** Wann beginnt die nächste Arbeitszeit? Text wie „heute 9 Uhr“. */
function nextStart(now = new Date()): string {
  const { start, days } = getLimits().workingHours;
  for (let i = 0; i < 8; i++) {
    const d = new Date(now); d.setDate(now.getDate() + i); d.setHours(start, 0, 0, 0);
    if (days.includes(d.getDay()) && d > now) {
      return i === 0 ? `heute ${start} Uhr` : i === 1 ? `morgen ${start} Uhr` : `${["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"][d.getDay()]} ${start} Uhr`;
    }
  }
  return "zur Arbeitszeit";
}

export interface GuardStatus {
  /** ok = arbeitet, wait = wartet aus gutem Grund, stop = steht und braucht Aufmerksamkeit */
  level: "ok" | "wait" | "stop";
  /** Ein Satz in Klartext, warum der Planer so steht. */
  reason: string;
  /** Weitere Bremsen, die gerade wirken. */
  notes: string[];
}

/** Der Wächter: sagt in Klartext, ob und warum der Planer steht oder bremst. */
export function guardStatus(opts: { loggedIn?: boolean | null; now?: Date } = {}): GuardStatus {
  const now = opts.now ?? new Date();
  const cfg = getLimits();
  const prot = getProtection();
  const notes: string[] = [];

  const a = acceptance(now);
  const factor = inviteFactor(now);
  if (factor < 1 && a.rate !== null) {
    notes.push(`Einladungen gebremst auf ${Math.round(factor * 100)} %: Annahmequote ${Math.round(a.rate * 100)} % liegt unter ${Math.round(prot.minAcceptRate * 100)} %.`);
  }
  notes.push(...guardNotes());
  const open = openInvites();
  if (open >= prot.maxOpenInvites) notes.push(`Keine neuen Einladungen: ${open} offene Einladungen, erlaubt sind ${prot.maxOpenInvites}. Alte werden zurückgezogen.`);
  const inv = usage("invite", now, cfg);
  if (inv.today >= dailyQuota(cfg, "invite", now)) notes.push(`Einladungen: Tageslimit erreicht (${inv.today} von ${dailyQuota(cfg, "invite", now)}).`);

  const p = isPaused();
  if (p.paused) return { level: "stop", reason: `Pausiert: ${p.reason ?? "von dir angehalten. Zum Weiterlaufen auf „Planer starten“ tippen"}`, notes };
  const loop = loopInfo();
  if (!loop.running) return { level: "stop", reason: "Der Planer läuft nicht. Bitte schließe den Outreach-Bot und öffne ihn noch einmal.", notes };
  if (Date.now() - Math.max(loop.beatAt, lastWake()) > 20 * 60_000) return { level: "stop", reason: "Der Planer reagiert seit über 20 Minuten nicht. Bitte schließe den Outreach-Bot und öffne ihn noch einmal.", notes };
  if (opts.loggedIn === false) return { level: "stop", reason: "Du bist nicht bei LinkedIn angemeldet. Bitte melde dich unter Einstellungen einmal an.", notes };
  if (!isWorkingTime(cfg, now)) return { level: "wait", reason: `Außerhalb der Arbeitszeit, weiter ${nextStart(now)}.`, notes };
  const active = (db.prepare("SELECT COUNT(*) AS n FROM campaigns WHERE active = 1 AND account_id = ?").get(currentAccountId()) as { n: number }).n;
  if (!active) return { level: "wait", reason: "Es läuft keine Kampagne, deshalb gibt es nichts zu tun. Starte eine unter Kampagnen.", notes };
  return { level: "ok", reason: "Der Planer arbeitet.", notes };
}

export const protectionRouter = express.Router();
const wrap = (fn: (req: express.Request) => unknown) => (req: express.Request, res: express.Response) => {
  try { res.json(fn(req) ?? { ok: true }); } catch (e) { res.status(400).json({ error: klartext(e) }); }
};

function overview() {
  const a = acceptance();
  return {
    config: getProtection(),
    acceptRate: a.rate, sample: a.sample, accepted: a.accepted,
    factor: inviteFactor(),
    openInvites: openInvites(),
    notesThisMonth: notesThisMonth(),
    withdrawnToday: withdrawnToday(),
  };
}

protectionRouter.get("/api/protection", wrap(() => overview()));
protectionRouter.post("/api/protection", wrap((req) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const num = (k: keyof ProtectionConfig, min: number, max: number, int = true) => {
    if (b[k] === undefined) return undefined;
    const v = Number(b[k]);
    if (!Number.isFinite(v) || v < min || v > max) throw new Error(`Dieser Wert passt nicht: ${k}. Bitte trage eine Zahl ein.`);
    return int ? Math.round(v) : v;
  };
  const patch: Partial<ProtectionConfig> = {};
  for (const [k, min, max, int] of [
    ["minAcceptRate", 0, 1, false], ["minSample", 5, 500], ["withdrawAfterDays", 3, 60],
    ["maxOpenInvites", 20, 500], ["noteMonthlyLimit", 0, 1000], ["withdrawPerDay", 1, 30],
  ] as [keyof ProtectionConfig, number, number, boolean?][]) {
    const v = num(k, min, max, int ?? true);
    if (v !== undefined) (patch as Record<string, number>)[k] = v;
  }
  setAccountSetting("protection", { ...getProtection(), ...patch });
  resetProtectionCache();
  return overview();
}));
