import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import express from "express";
import type { Request, Response } from "express";
import { db, getSetting, setSetting } from "./db.ts";
import { acceptInvite, inviteInfo, verifyUser } from "./users.ts";
import { audit } from "./audit.ts";
import { klartext } from "./texte.ts";

/**
 * Zugriff vom Handy (siehe docs/HANDY.md).
 *
 * Die App lauscht weiter nur auf 127.0.0.1. Ein privater Tunnel (Tailscale "serve")
 * reicht Anfragen von Saschas eigenen Geräten an localhost weiter und behält dabei
 * den Hostnamen (z. B. "mein-pc.tailnet.ts.net"). Nur Hostnamen aus REMOTE_HOST
 * werden als Fernzugriff akzeptiert, und dafür ist immer ein Login nötig.
 */

// "__Host-": Browser akzeptieren das Cookie nur über HTTPS, ohne Domain, für den ganzen Pfad
export const SESSION_COOKIE = "__Host-ob_session";
const SESSION_DAYS = 30;
const MIN_PASSWORD = 10;
const MAX_FAILS = 5;
const FAIL_WINDOW_MS = 15 * 60_000;

db.exec(`
CREATE TABLE IF NOT EXISTS remote_sessions (
  token_hash TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  device TEXT NOT NULL DEFAULT ''
);
`);
// Team: user_id leer = Inhaber (Handy-Passwort), sonst das Team-Mitglied
try { db.exec("ALTER TABLE remote_sessions ADD COLUMN user_id INTEGER"); } catch { /* Spalte gibt es schon */ }

/** Erlaubte Hostnamen für den Fernzugriff aus .env (kommagetrennt). */
export function remoteHosts(): string[] {
  return (process.env.REMOTE_HOST ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/:\d+$/, ""))
    .filter(Boolean);
}

/**
 * Eigener Port nur für den Tunnel ("tailscale serve" zeigt hierhin, nicht auf PORT).
 * Alles, was auf diesem Port ankommt, gilt als Fernzugriff, egal welchen Host-Kopf es mitbringt.
 * So kann ein Gerät im Tailnet sich nicht per "Host: localhost" als PC ausgeben.
 */
export function remotePort(): number {
  const n = Number(process.env.REMOTE_PORT || 3001);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error("Die Einstellung für den Handy-Zugang ist ungültig. Bitte trage dort eine Zahl zwischen 1 und 65535 ein.");
  return n;
}

/** Hostname der Anfrage ohne Port, klein geschrieben. */
export function hostOf(req: Request): string {
  return (req.headers.host ?? "").toLowerCase().replace(/:\d+$/, "");
}

export const isLocalHost = (host: string) => host === "localhost" || host === "127.0.0.1";

// ---- Passwort ----
type PwRecord = { salt: string; hash: string };

function hashPassword(pw: string, salt: Buffer): Buffer {
  return scryptSync(pw.normalize("NFKC"), salt, 64);
}

export function passwordSet(): boolean {
  return !!getSetting<PwRecord | null>("remotePassword", null);
}

export function setPassword(pw: string): void {
  if (typeof pw !== "string" || pw.length < MIN_PASSWORD) {
    throw new Error(`Das Passwort ist zu kurz. Bitte nimm mindestens ${MIN_PASSWORD} Zeichen.`);
  }
  if (pw.length > 200) throw new Error("Das Passwort ist zu lang. Bitte nimm ein kürzeres.");
  const salt = randomBytes(16);
  setSetting("remotePassword", { salt: salt.toString("hex"), hash: hashPassword(pw, salt).toString("hex") });
  // Neues Passwort: alle Geräte müssen sich neu anmelden
  db.prepare("DELETE FROM remote_sessions").run();
}

export function checkPassword(pw: unknown): boolean {
  const rec = getSetting<PwRecord | null>("remotePassword", null);
  if (!rec || typeof pw !== "string" || pw.length > 200) return false;
  const want = Buffer.from(rec.hash, "hex");
  const got = hashPassword(pw, Buffer.from(rec.salt, "hex"));
  return got.length === want.length && timingSafeEqual(got, want);
}

// ---- Fehlversuche bremsen ----
// Bewusst global statt pro IP: hinter dem Tunnel kommen alle Anfragen von 127.0.0.1,
// und es gibt nur einen Nutzer.
let fails: number[] = [];
export function loginBlockedFor(now = Date.now()): number {
  fails = fails.filter((t) => now - t < FAIL_WINDOW_MS);
  return fails.length >= MAX_FAILS ? Math.ceil((fails[0] + FAIL_WINDOW_MS - now) / 1000) : 0;
}
export function resetLoginFails() {
  fails = [];
}

// ---- Sitzungen ----
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

function cookieHeader(value: string, maxAgeSec: number) {
  return `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=Strict`;
}

const touched = new Map<string, number>();

/** true, wenn die Anfrage ein gültiges Sitzungs-Cookie mitbringt. Verlängert die Sitzung bei Nutzung. */
export function hasSession(req: Request, res?: Response): boolean {
  return sessionUser(req, res) !== undefined;
}

/** undefined = keine gültige Sitzung, null = Inhaber, Zahl = Team-Mitglied. */
export function sessionUser(req: Request, res?: Response): number | null | undefined {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token || !/^[A-Za-z0-9_-]{40,64}$/.test(token)) return undefined;
  const h = sha(token);
  const row = db.prepare("SELECT user_id FROM remote_sessions WHERE token_hash = ? AND expires_at > datetime('now')").get(h) as { user_id: number | null } | undefined;
  if (!row) return undefined;
  // höchstens alle 5 Minuten in die Datenbank schreiben
  const now = Date.now();
  if (now - (touched.get(h) ?? 0) > 5 * 60_000) {
    touched.set(h, now);
    db.prepare(
      `UPDATE remote_sessions SET last_seen = datetime('now'), expires_at = datetime('now', ? || ' days') WHERE token_hash = ?`,
    ).run(String(SESSION_DAYS), h);
    // Cookie mitverlängern, sonst wirft der Browser es 30 Tage nach dem Login trotzdem weg
    res?.setHeader("Set-Cookie", cookieHeader(token, SESSION_DAYS * 86400));
  }
  return row.user_id ?? null;
}

function createSession(req: Request, res: Response, userId: number | null = null) {
  const token = randomBytes(32).toString("base64url");
  const device = String(req.get("user-agent") ?? "").slice(0, 160);
  db.prepare(
    `INSERT INTO remote_sessions (token_hash, expires_at, device, user_id) VALUES (?, datetime('now', ? || ' days'), ?, ?)`,
  ).run(sha(token), String(SESSION_DAYS), device, userId);
  db.prepare("DELETE FROM remote_sessions WHERE expires_at <= datetime('now')").run();
  res.setHeader("Set-Cookie", cookieHeader(token, SESSION_DAYS * 86400));
}

// ---- Erstes Passwort vom Handy aus ----
/**
 * "tailscale serve" hängt jeder Anfrage aus dem Tailnet die Anmeldung des Absenders an
 * (Kopf Tailscale-User-Login) und überschreibt dabei, was der Absender selbst mitschickt.
 * Ist REMOTE_TAILSCALE_USER (dein Tailscale-Konto) gesetzt, darf genau dieses Konto das ERSTE Passwort
 * auch vom Handy festlegen, solange noch keins existiert. Ändern oder ersetzen geht weiterhin nur am PC.
 * Nur Anfragen, die der Tunnel selbst von 127.0.0.1 weiterreicht, zählen; Funnel-Anfragen (öffentlich) nie.
 */
export function tailscaleUser(): string {
  return (process.env.REMOTE_TAILSCALE_USER ?? "").trim().toLowerCase();
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

export function hasTailscaleIdentity(req: Request): boolean {
  const want = tailscaleUser();
  if (!want) return false;
  if (!LOOPBACK.has(req.socket.remoteAddress ?? "")) return false;
  if (req.headers["tailscale-funnel-request"] !== undefined) return false;
  const got = req.headers["tailscale-user-login"];
  return typeof got === "string" && got.trim().toLowerCase() === want;
}

/** Pfade, die über den Fernzugang auch ohne Login erreichbar sind (nur Login-Seite und App-Hülle ohne Daten). */
export function isPublicPath(p: string): boolean {
  return [
    "/login.html", "/offline.html", "/manifest.webmanifest", "/sw.js", "/ui/app.css", "/ui/shell.js",
    "/api/auth/login", "/api/auth/status", "/api/auth/setup", "/api/auth/invite-info", "/api/auth/invite-accept",
  ].includes(p) || /^\/icons\/[\w.-]+\.(png|svg)$/.test(p);
}

// ---- Routen ----
export const authRouter = express.Router();

const isRemote = (res: Response) => res.locals.remote === true;

authRouter.get("/status", (req, res) => {
  const remote = isRemote(res);
  res.json({
    remote,
    loggedIn: remote ? hasSession(req) : true,
    teamLogin: db.prepare("SELECT 1 FROM users WHERE active = 1 LIMIT 1").get() !== undefined,
    passwordSet: passwordSet(),
    // true: dieses Gerät darf das erste Passwort festlegen (Tailscale-Konto stimmt, noch kein Passwort)
    canSetup: remote && !passwordSet() && hasTailscaleIdentity(req),
    // Details nur am PC selbst
    ...(remote ? {} : {
      remoteHosts: remoteHosts(),
      sessions: db.prepare(
        "SELECT created_at, last_seen, device FROM remote_sessions WHERE expires_at > datetime('now') ORDER BY last_seen DESC",
      ).all(),
    }),
  });
});

authRouter.post("/login", (req, res) => {
  if (!isRemote(res)) return res.json({ ok: true, local: true });
  const wait = loginBlockedFor();
  if (wait) {
    res.setHeader("Retry-After", String(wait));
    return res.status(429).json({ error: `Das Passwort war zu oft falsch. Bitte versuche es in ${Math.ceil(wait / 60)} Minuten noch einmal.` });
  }
  // Mit Namen: Team-Mitglied. Ohne Namen: Inhaber mit dem Handy-Passwort.
  const teamName = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  if (teamName) {
    const user = verifyUser(teamName, req.body?.password);
    if (!user) {
      fails.push(Date.now());
      console.warn(`[Fernzugriff] Fehlgeschlagener Login (${fails.length}/${MAX_FAILS})`);
      return res.status(401).json({ error: "Name oder Passwort stimmen nicht. Bitte versuche es noch einmal." });
    }
    resetLoginFails();
    createSession(req, res, user.id);
    audit(user.name, "login", "Angemeldet");
    console.log(`[Fernzugriff] ${user.name} angemeldet`);
    return res.json({ ok: true });
  }
  if (!passwordSet()) {
    return res.status(403).json({ error: "Es gibt noch kein Passwort. Bitte lege es am PC unter Einstellungen → Zugriff vom Handy fest." });
  }
  if (!checkPassword(req.body?.password)) {
    fails.push(Date.now());
    console.warn(`[Fernzugriff] Fehlgeschlagener Login (${fails.length}/${MAX_FAILS})`);
    return res.status(401).json({ error: "Das Passwort stimmt nicht. Bitte versuche es noch einmal." });
  }
  resetLoginFails();
  createSession(req, res);
  audit("Inhaber", "login", "Neues Gerät angemeldet");
  console.log("[Fernzugriff] Neues Gerät angemeldet");
  res.json({ ok: true });
});

// Einladungslink: Name und Rolle anzeigen, dann Passwort wählen. Der Link ist 256 Bit zufällig, Raten ist aussichtslos.
authRouter.post("/invite-info", (req, res) => {
  const info = inviteInfo(req.body?.token);
  if (!info) return res.status(404).json({ error: "Der Einladungslink gilt nicht mehr. Bitte lass dir einen neuen Link schicken." });
  res.json(info);
});
authRouter.post("/invite-accept", (req, res) => {
  if (!isRemote(res)) return res.status(403).json({ error: "Dieser Link gehört aufs Handy. Bitte öffne ihn dort." });
  try {
    const user = acceptInvite(req.body?.token, req.body?.password);
    createSession(req, res, user.id);
    audit(user.name, "team", "Einladung angenommen");
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: klartext(e) });
  }
});

// Erstes Passwort vom Handy: nur solange keins existiert und nur mit dem eigenen Tailscale-Konto
authRouter.post("/setup", (req, res) => {
  if (!isRemote(res)) return res.status(403).json({ error: "Das geht nur am PC. Bitte öffne dort Einstellungen → Zugriff vom Handy." });
  if (passwordSet() || !hasTailscaleIdentity(req)) {
    return res.status(403).json({ error: "Das Passwort lässt sich nur am PC ändern. Bitte öffne dort Einstellungen → Zugriff vom Handy." });
  }
  try {
    setPassword(req.body?.password);
  } catch (e) {
    return res.status(400).json({ error: klartext(e) });
  }
  createSession(req, res);
  console.log("[Fernzugriff] Erstes Passwort vom Handy festgelegt");
  res.json({ ok: true });
});

authRouter.post("/logout", (req, res) => {
  const token = readCookie(req, SESSION_COOKIE);
  if (token) db.prepare("DELETE FROM remote_sessions WHERE token_hash = ?").run(sha(token));
  res.setHeader("Set-Cookie", cookieHeader("", 0));
  res.json({ ok: true });
});

authRouter.post("/logout-all", (_req, res) => {
  db.prepare("DELETE FROM remote_sessions").run();
  res.setHeader("Set-Cookie", cookieHeader("", 0));
  res.json({ ok: true });
});

// Passwort nur am PC selbst setzen oder ändern
authRouter.post("/password", (req, res) => {
  if (isRemote(res)) return res.status(403).json({ error: "Das Passwort lässt sich nur am PC ändern. Bitte öffne dort Einstellungen → Zugriff vom Handy." });
  try {
    setPassword(req.body?.password);
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: klartext(e) });
  }
});
