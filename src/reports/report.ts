import { db, getSetting, setSetting } from "../db.ts";
import { currentAccountId, withAccount } from "../scope.ts";
import "../calendar/store.ts"; // legt die Tabelle appointments an
import { dailyQuota, getLimits, usage, weeklyQuota } from "../limits.ts";
import { pushNotification } from "../notify.ts";
import { sendPush } from "../push.ts";
import type { ActionType } from "../types.ts";

/**
 * Berichte: Wochenbericht (Mo bis So, kommt jede Woche von selbst) und Kampagnenvergleich.
 * Alle Zahlen kommen direkt aus der Datenbank (Tabelle actions, enrollments, appointments)
 * und werden wie in src/insights/routes.ts gezählt: je Person einmal.
 */
db.exec(`
CREATE TABLE IF NOT EXISTS weekly_reports (
  week_start TEXT PRIMARY KEY,         -- Montag, Ortszeit "YYYY-MM-DD"
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  json TEXT NOT NULL
);
`);
// Mehrere LinkedIn-Konten: je Konto eigene Wochenberichte. Der Schlüssel war nur die Woche, jetzt Konto und Woche;
// SQLite kann einen Schlüssel nicht ändern, darum wird die Tabelle einmal umgebaut (alte Berichte gehören zum Hauptkonto).
if (!(db.prepare("PRAGMA table_info(weekly_reports)").all() as { name: string }[]).some((c) => c.name === "account_id")) {
  db.exec("BEGIN");
  try {
    db.exec(`
    CREATE TABLE weekly_reports_neu (
      account_id INTEGER NOT NULL DEFAULT 1,
      week_start TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      json TEXT NOT NULL,
      PRIMARY KEY (account_id, week_start)
    );
    INSERT INTO weekly_reports_neu (account_id, week_start, created_at, json) SELECT 1, week_start, created_at, json FROM weekly_reports;
    DROP TABLE weekly_reports;
    ALTER TABLE weekly_reports_neu RENAME TO weekly_reports;`);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

const TYPES: ActionType[] = ["visit", "invite", "message", "email"];

export interface Metrics {
  sent: Record<ActionType, number>;
  invited: number; accepted: number; acceptRate: number;
  messaged: number; replied: number; replyRate: number;
  appointments: number;
  errors: number;
}

export const pad = (n: number) => String(n).padStart(2, "0");
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Datum "YYYY-MM-DD" um n Tage verschieben (Ortszeit, mittags gerechnet gegen Sommerzeit-Sprünge). */
export function addDays(key: string, n: number): string {
  const [y, m, d] = key.split("-").map(Number);
  return dayKey(new Date(y, m - 1, d + n, 12));
}
/** Montag der Woche, in der `now` liegt. */
export function mondayOf(now = new Date()): string {
  const t = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  return dayKey(new Date(t.getFullYear(), t.getMonth(), t.getDate() - ((t.getDay() + 6) % 7), 12));
}
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export function validDay(v: unknown): v is string {
  if (typeof v !== "string" || !DAY_RE.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  const t = new Date(y, m - 1, d, 12);
  return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d;
}

/** Kennzahlen für die Tage von..bis (beide eingeschlossen, Ortszeit), optional nur eine Kampagne. */
export function metrics(from: string, to: string, campaignId?: number): Metrics {
  const scope = campaignId ? "AND a.campaign_id = ?" : "";
  const base = [from, to, ...(campaignId ? [campaignId] : [])] as (string | number)[];
  const acc = currentAccountId();
  const win = `date(a.at, 'localtime') BETWEEN ? AND ? AND a.account_id = ${acc}`;

  const sent = { visit: 0, invite: 0, message: 0, email: 0 } as Record<ActionType, number>;
  const rows = db.prepare(
    `SELECT a.type, COUNT(*) AS n FROM actions a
     WHERE a.ok = 1 AND a.type IN ('visit','invite','message','email') AND ${win} ${scope} GROUP BY a.type`,
  ).all(...base) as { type: ActionType; n: number }[];
  for (const r of rows) sent[r.type] = r.n;

  const distinct = (where: string) => (db.prepare(
    `SELECT COUNT(DISTINCT a.contact_id) AS n FROM actions a
     WHERE a.ok = 1 AND a.contact_id IS NOT NULL AND ${win} AND ${where} ${scope}`,
  ).get(...base) as { n: number }).n;
  const invited = distinct("a.type = 'invite'");
  const accepted = distinct("a.type = 'visit' AND a.detail LIKE '%Einladung angenommen%'");
  const messaged = distinct("a.type IN ('message','email')");
  const replied = distinct("a.type = 'reply_detected'");

  const errors = (db.prepare(
    `SELECT COUNT(*) AS n FROM actions a WHERE a.ok = 0 AND a.type IN ('visit','invite','message','email') AND ${win} ${scope}`,
  ).get(...base) as { n: number }).n;

  // Termine, die in dem Zeitraum entstanden sind (ohne abgesagte); je Kampagne über die Kontakte der Kampagne
  const aScope = campaignId ? "AND p.contact_id IN (SELECT contact_id FROM enrollments WHERE campaign_id = ?)" : "";
  const appointments = (db.prepare(
    `SELECT COUNT(*) AS n FROM appointments p
     WHERE p.status != 'cancelled' AND p.account_id = ${acc} AND date(p.created_at, 'localtime') BETWEEN ? AND ? ${aScope}`,
  ).get(...base) as { n: number }).n;

  return {
    sent, invited, accepted, acceptRate: invited ? Math.min(1, accepted / invited) : 0,
    messaged, replied, replyRate: messaged ? Math.min(1, replied / messaged) : 0,
    appointments, errors,
  };
}

export interface ErrorGroup { type: ActionType; detail: string; n: number }

function topErrors(from: string, to: string): ErrorGroup[] {
  return db.prepare(
    `SELECT a.type, COALESCE(NULLIF(trim(a.detail), ''), 'ohne Angabe') AS detail, COUNT(*) AS n FROM actions a
     WHERE a.ok = 0 AND a.type IN ('visit','invite','message','email') AND date(a.at, 'localtime') BETWEEN ? AND ? AND a.account_id = ?
     GROUP BY a.type, detail ORDER BY n DESC, a.type LIMIT 5`,
  ).all(from, to, currentAccountId()).map((r) => ({ ...r })) as unknown as ErrorGroup[];
}

export interface WeekReport {
  weekStart: string; from: string; to: string;
  /** true, wenn die Woche noch läuft (Zahlen bis heute). */
  partial: boolean;
  current: Metrics; previous: Metrics; errors: ErrorGroup[];
  campaigns: CampaignRow[];
  generatedAt: string;
}

/** Bericht für die Woche ab `weekStart` (ein Montag). Zeitraum davor = Vergleichswoche. */
export function buildWeek(weekStart: string, now = new Date()): WeekReport {
  const end = addDays(weekStart, 6);
  const today = dayKey(now);
  const to = end > today ? today : end;
  const prevStart = addDays(weekStart, -7);
  return {
    weekStart, from: weekStart, to, partial: end > today,
    current: metrics(weekStart, to),
    previous: metrics(prevStart, addDays(prevStart, 6)),
    errors: topErrors(weekStart, to),
    campaigns: compare(weekStart, to),
    generatedAt: now.toISOString(),
  };
}

export interface CampaignRow extends Metrics {
  id: number; name: string; active: boolean; enrolled: number; running: number; stopped: number;
}

/** Vergleich aller Kampagnen in einem Zeitraum. Sortiert nach Antworten, dann Annahmen. */
export function compare(from: string, to: string): CampaignRow[] {
  const camps = db.prepare(
    `SELECT k.id, k.name, k.active, COUNT(e.id) AS enrolled, COALESCE(SUM(e.state = 'active'), 0) AS running,
            COALESCE(SUM(e.state IN ('failed','unsubscribed')), 0) AS stopped
     FROM campaigns k LEFT JOIN enrollments e ON e.campaign_id = k.id WHERE k.account_id = ? GROUP BY k.id`,
  ).all(currentAccountId()) as { id: number; name: string; active: number; enrolled: number; running: number; stopped: number }[];
  return camps
    .map((k) => ({ ...metrics(from, to, k.id), id: k.id, name: k.name, active: !!k.active, enrolled: k.enrolled, running: k.running, stopped: k.stopped }))
    .sort((a, b) => b.replied - a.replied || b.accepted - a.accepted || b.messaged - a.messaged || a.id - b.id);
}

/** Kontingent je Aktion: heute und rollierende Woche, wie der Planer zählt. */
export function quotas(now = new Date()) {
  const cfg = getLimits();
  return TYPES.map((type) => {
    const u = usage(type, now, cfg);
    return { type, today: u.today, dailyQuota: dailyQuota(cfg, type, now), week: u.week, weeklyQuota: weeklyQuota(cfg, type, now) };
  });
}

// ---- Wöchentlich von selbst ----
export interface ReportSettings { push: boolean }
export const reportSettings = (): ReportSettings => ({ push: true, ...getSetting<Partial<ReportSettings>>("reportSettings", {}) });
export function saveReportSettings(p: Partial<ReportSettings>): ReportSettings {
  const next = { ...reportSettings(), ...(typeof p.push === "boolean" ? { push: p.push } : {}) };
  setSetting("reportSettings", next);
  return next;
}

export const storedWeeks = () =>
  (db.prepare("SELECT week_start FROM weekly_reports WHERE account_id = ? ORDER BY week_start DESC LIMIT 26").all(currentAccountId()) as { week_start: string }[]).map((r) => r.week_start);
export function storedWeek(weekStart: string): WeekReport | null {
  const r = db.prepare("SELECT json FROM weekly_reports WHERE account_id = ? AND week_start = ?").get(currentAccountId(), weekStart) as { json: string } | undefined;
  return r ? (JSON.parse(r.json) as WeekReport) : null;
}

const sum = (m: Metrics) => m.sent.visit + m.sent.invite + m.sent.message + m.sent.email;
const pct = (v: number) => `${Math.round(v * 100)} %`;

export function summaryText(r: WeekReport): string {
  const c = r.current;
  const parts = [
    `${c.replied} ${c.replied === 1 ? "Antwort" : "Antworten"}`,
    c.invited ? `Annahmequote ${pct(c.acceptRate)}` : "",
    `${c.appointments} ${c.appointments === 1 ? "Termin" : "Termine"}`,
    c.errors ? `${c.errors} ${c.errors === 1 ? "Fehler" : "Fehler"}` : "keine Fehler",
  ].filter(Boolean);
  return parts.join(" · ");
}

/**
 * Erzeugt den Bericht der letzten vollen Woche, wenn es ihn noch nicht gibt (ab Montag 8 Uhr).
 * Gibt den neuen Bericht zurück oder null. Meldung nur, wenn die Woche höchstens 3 Tage her ist
 * und etwas passiert ist (ein Rechner, der lange aus war, soll nicht alte Wochen melden).
 */
export async function ensureWeeklyReport(now = new Date(), notify = true): Promise<WeekReport | null> {
  if (now.getHours() < 8) return null;
  const weekStart = addDays(mondayOf(now), -7);
  if (storedWeek(weekStart)) return null;
  const rep = buildWeek(weekStart, now);
  const acc = currentAccountId();
  db.prepare("INSERT OR IGNORE INTO weekly_reports (account_id, week_start, json) VALUES (?, ?, ?)").run(acc, weekStart, JSON.stringify(rep));
  db.prepare("DELETE FROM weekly_reports WHERE account_id = ? AND week_start NOT IN (SELECT week_start FROM weekly_reports WHERE account_id = ? ORDER BY week_start DESC LIMIT 52)").run(acc, acc);
  const fresh = now.getTime() - new Date(`${rep.to}T12:00:00`).getTime() < 4 * 86_400_000;
  if (notify && fresh && (sum(rep.current) > 0 || rep.current.replied > 0)) {
    const text = summaryText(rep);
    // bei mehreren Konten steht dabei, um welches es geht
    const many = (db.prepare("SELECT COUNT(*) AS n FROM accounts WHERE active = 1").get() as { n: number }).n > 1;
    const name = (db.prepare("SELECT name FROM accounts WHERE id = ?").get(acc) as { name: string } | undefined)?.name ?? "";
    const title = many && name ? `Wochenbericht · ${name}`.slice(0, 60) : "Wochenbericht";
    pushNotification({ channel: "system", title, text, url: "/reports.html", neutral: { title: "Wochenbericht", text } });
    if (reportSettings().push) {
      await sendPush({ title, body: text, url: "/m/#bericht", tag: `weekly-report-${acc}`, neutral: { title: "Wochenbericht", body: text } })
        .catch((e) => console.error("Wochenbericht-Push:", (e as Error).message));
    }
  }
  return rep;
}

let started = false;
export function startReports(): void {
  if (started) return;
  started = true;
  const tick = async () => {
    const accounts = (db.prepare("SELECT id FROM accounts WHERE active = 1 ORDER BY id").all() as { id: number }[]).map((a) => a.id);
    for (const id of accounts) {
      await withAccount(id, () => ensureWeeklyReport()).catch((e) => console.error(`[Wochenbericht] Konto ${id}:`, (e as Error).message));
    }
  };
  setTimeout(tick, 3 * 60_000).unref();
  setInterval(tick, 30 * 60_000).unref();
}
