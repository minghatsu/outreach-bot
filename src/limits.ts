import { db, getAccountSetting } from "./db.ts";
import { currentAccountId } from "./scope.ts";
import type { ActionType } from "./types.ts";
import { inviteFactor, openInviteCapReached } from "./protection.ts";

export interface LimitConfig {
  /** Maximum pro Tag; die echte Tagesquote liegt zufällig bei 80–100 % davon. */
  daily: Record<ActionType, number>;
  weekly: Record<ActionType, number>;
  /** Bis zu diesem Datum (YYYY-MM-DD) gelten halbe Werte. */
  warmupUntil: string | null;
  /** Arbeitszeiten in Ortszeit des Rechners. Tage: 0 = Sonntag … 6 = Samstag. */
  workingHours: { start: number; end: number; days: number[] };
  /** Zufällige Pause zwischen zwei Aktionen in Minuten. */
  delayMinutes: { min: number; max: number };
}

// Bewusst unter den Waalaxy-Pro-Werten und unter den gängigen "sicheren" Branchenwerten.
export const DEFAULT_LIMITS: LimitConfig = {
  daily: { visit: 40, invite: 10, message: 30, email: 40, follow: 15, like: 20, endorse: 8, react: 25 },
  weekly: { visit: 200, invite: 50, message: 150, email: 200, follow: 75, like: 100, endorse: 40, react: 120 },
  warmupUntil: null,
  workingHours: { start: 9, end: 18, days: [1, 2, 3, 4, 5] },
  delayMinutes: { min: 3, max: 9 },
};

/** Obergrenzen, damit ein Tippfehler (z. B. 1000 Einladungen) das Konto nie gefährdet. */
const MAX_DAILY = 500;
const MAX_WEEKLY = 2500;

const clampInt = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === "number" || (typeof v === "string" && v.trim() !== "") ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};

/**
 * Macht aus beliebigen gespeicherten oder gesendeten Werten eine gültige Einstellung:
 * Zahlen begrenzt, kaputte Werte durch Standardwerte ersetzt, Arbeitszeit mit Anfang vor Ende,
 * Pause mit Minimum unter Maximum.
 */
export function sanitizeLimits(input: unknown): LimitConfig {
  const raw = (input && typeof input === "object" ? input : {}) as Partial<LimitConfig>;
  const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
  const daily = {} as Record<ActionType, number>;
  const weekly = {} as Record<ActionType, number>;
  for (const t of Object.keys(DEFAULT_LIMITS.daily) as ActionType[]) {
    daily[t] = clampInt(obj(raw.daily)[t], 0, MAX_DAILY, DEFAULT_LIMITS.daily[t]);
    weekly[t] = clampInt(obj(raw.weekly)[t], 0, MAX_WEEKLY, DEFAULT_LIMITS.weekly[t]);
  }
  const wh = obj(raw.workingHours);
  const start = clampInt(wh.start, 0, 23, DEFAULT_LIMITS.workingHours.start);
  const end = Math.max(start + 1, clampInt(wh.end, 1, 24, DEFAULT_LIMITS.workingHours.end));
  const validDays = Array.isArray(wh.days)
    ? [...new Set(wh.days.filter((d) => typeof d === "number" || (typeof d === "string" && d.trim() !== "")).map(Number)
        .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort()
    : [];
  // ohne gültigen Tag würde der Planer nie laufen: dann gelten die Standardtage
  const days = validDays.length ? validDays : DEFAULT_LIMITS.workingHours.days;
  const dm = obj(raw.delayMinutes);
  const min = clampInt(dm.min, 1, 120, DEFAULT_LIMITS.delayMinutes.min);
  const max = Math.max(min, clampInt(dm.max, 1, 240, DEFAULT_LIMITS.delayMinutes.max));
  const warmupUntil = typeof raw.warmupUntil === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.warmupUntil) ? raw.warmupUntil : null;
  return { daily, weekly, warmupUntil, workingHours: { start, end, days }, delayMinutes: { min, max } };
}

export function getLimits(): LimitConfig {
  return sanitizeLimits(getAccountSetting<Partial<LimitConfig>>("limits", {}));
}

function localDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Stabile Pseudozufallszahl 0..1 pro Tag und Aktionstyp, damit die Quote über den Tag gleich bleibt. */
export function dailyJitter(dateKey: string, type: string): number {
  let h = 2166136261;
  for (const c of `${dateKey}:${type}`) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

/** Diese Aktionen bremst der Kontoschutz mit, wenn die Annahmequote schlecht ist. */
const brakes = (type: ActionType) => type === "invite" || type === "follow" || type === "like" || type === "endorse";

export function dailyQuota(cfg: LimitConfig, type: ActionType, now = new Date()): number {
  const key = localDateKey(now);
  let max = cfg.daily[type];
  if (cfg.warmupUntil && key <= cfg.warmupUntil) max = Math.floor(max / 2);
  const factor = 0.8 + 0.2 * dailyJitter(key, type);
  // Bei kleinen Limits (z. B. 1 pro Tag) nie auf 0 abrunden
  const base = max > 0 ? Math.max(1, Math.floor(max * factor)) : 0;
  // Kontoschutz: bei schlechter Annahmequote weniger Einladungen und weniger der neuen Aktionen
  return brakes(type) && base > 0 ? Math.max(1, Math.floor(base * inviteFactor(now))) : base;
}

export function weeklyQuota(cfg: LimitConfig, type: ActionType, now = new Date()): number {
  const key = localDateKey(now);
  const max = cfg.weekly[type];
  const base = cfg.warmupUntil && key <= cfg.warmupUntil ? Math.floor(max / 2) : max;
  return brakes(type) && base > 0 ? Math.max(1, Math.floor(base * inviteFactor(now))) : base;
}

export function isWorkingTime(cfg: LimitConfig, now = new Date()): boolean {
  const h = now.getHours() + now.getMinutes() / 60;
  return (
    cfg.workingHours.days.includes(now.getDay()) &&
    h >= cfg.workingHours.start &&
    h < cfg.workingHours.end
  );
}

function countSince(type: ActionType, sinceIso: string): number {
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM actions WHERE type = ? AND ok = 1 AND at >= ? AND account_id = ?")
    .get(type, sinceIso, currentAccountId()) as { n: number };
  return row.n;
}

/** SQLite speichert UTC als "YYYY-MM-DD HH:MM:SS". */
export function toSqlUtc(d: Date): string {
  return d.toISOString().replace("T", " ").slice(0, 19);
}

export function usage(type: ActionType, now = new Date()) {
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);
  // rollierendes 7-Tage-Fenster, so wie LinkedIn zählt
  const weekAgo = new Date(now.getTime() - 7 * 24 * 3600 * 1000);
  return {
    today: countSince(type, toSqlUtc(startOfDay)),
    week: countSince(type, toSqlUtc(weekAgo)),
  };
}

export function canDo(type: ActionType, cfg = getLimits(), now = new Date()): boolean {
  if (type === "invite" && openInviteCapReached()) return false;
  const u = usage(type, now);
  return u.today < dailyQuota(cfg, type, now) && u.week < weeklyQuota(cfg, type, now);
}

export function randomDelayMs(cfg: LimitConfig): number {
  const { min, max } = cfg.delayMinutes;
  return (min + Math.random() * (max - min)) * 60_000;
}
