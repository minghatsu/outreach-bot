/**
 * Konten und Rollen: wer darf was, und mit welchem LinkedIn-Konto arbeitet eine Anfrage.
 * Der Inhaber (PC ohne Login oder Handy mit dem Handy-Passwort) darf alles.
 * Alle anderen dürfen nur, was hier ausdrücklich erlaubt ist (Erlaubnisliste, alles andere ist zu).
 */
import express from "express";
import type { NextFunction, Request, Response } from "express";
import { db } from "./db.ts";
import { MAIN_ACCOUNT, withAccount } from "./scope.ts";
import { isPublicPath, sessionUser } from "./remote.ts";
import { ROLE_TEXT, accountIdsOf, createInvite, createUser, deleteUser, getUser, listInvites, listUsers, revokeInvite, updateUser, type Role } from "./users.ts";
import { audit, auditLabel, auditWho, listAudit } from "./audit.ts";
import { klartext } from "./texte.ts";

export interface Who { role: "owner" | Role; id: number | null; name: string }
export const whoOf = (res: Response): Who => res.locals.who as Who;

// Pfade, die Mitarbeiter und Leser nutzen dürfen (Daten sind dort nach Konto getrennt)
const TEAM_READ = ["/api/status", "/api/contacts", "/api/campaigns", "/api/queue", "/api/insights", "/api/protection", "/api/m/overview", "/api/team/me", "/api/notes", "/api/templates"];
const MEMBER_WRITE = ["/api/contacts", "/api/campaigns", "/api/pause", "/api/resume", "/api/m/replies", "/api/templates"];
// Nur der Inhaber
const OWNER_ONLY = ["/api/keys", "/api/backup", "/api/app", "/api/team/users", "/api/team/accounts", "/api/team/activity", "/api/privacy", "/api/problems"];
const AUTH_OPEN = ["/api/auth/status", "/api/auth/login", "/api/auth/logout", "/api/auth/setup", "/api/auth/invite-info", "/api/auth/invite-accept"];
const under = (p: string, prefix: string) => p === prefix || p.startsWith(prefix + "/");

/**
 * Express nimmt Pfade ohne Rücksicht auf Groß-/Kleinschreibung und mit Prozent-Kodierung an.
 * Die Rechteprüfung muss denselben Pfad sehen, sonst käme man mit /API/KEYS an der Sperre vorbei.
 * Unlesbare Pfade (kaputte Kodierung, doppelte Schrägstriche, ..) werden zu einem Pfad, den niemand außer dem Inhaber darf.
 */
const INVALID_PATH = "/api/?ungültig";
export function canonPath(raw: string): string {
  let p: string;
  try { p = decodeURIComponent(raw).toLowerCase(); } catch { return INVALID_PATH; }
  if (p.includes("//") || /\/\.\.?(\/|$)/.test(p) || p.includes("\0") || p.includes("\\")) return INVALID_PATH;
  return p.length > 1 ? p.replace(/\/+$/, "") : p;
}

export function allowed(role: Who["role"], method: string, p: string): boolean {
  if (p.startsWith("/api/auth")) return role === "owner" || AUTH_OPEN.includes(p);
  if (role === "owner") return true;
  if (p === INVALID_PATH) return false;
  if (OWNER_ONLY.some((x) => under(p, x))) return false;
  if (role === "admin") return true;
  if (p === "/api/team/me") return method === "GET";
  // Der Datenexport enthält auch Nachrichten, die Mitarbeiter und Leser sonst nicht sehen: nur Inhaber und Verwalter
  if (/^\/api\/contacts\/[^/]+\/export$/.test(p)) return false;
  const read = method === "GET" || method === "HEAD";
  if (read) return TEAM_READ.some((x) => under(p, x));
  if (role === "viewer") return false;
  // Zusammenführen betrifft alle Konten gleichzeitig
  if (p === "/api/contacts/merge-duplicates") return false;
  return MEMBER_WRITE.some((x) => under(p, x));
}

/** Konten, die dieser Nutzer sehen darf (Inhaber und Verwalter: alle). */
export function visibleAccounts(who: Who): { id: number; name: string; active: number }[] {
  const all = db.prepare("SELECT id, name, active FROM accounts ORDER BY id").all() as { id: number; name: string; active: number }[];
  if (who.role === "owner" || who.role === "admin") return all;
  const mine = new Set(accountIdsOf(who.id!));
  return all.filter((a) => mine.has(a.id) && a.active);
}

export function teamAccess(req: Request, res: Response, next: NextFunction) {
  const p = canonPath(req.path);
  let who: Who = { role: "owner", id: null, name: "Inhaber" };
  if (res.locals.remote) {
    const uid = sessionUser(req);
    if (uid === undefined) {
      // Ohne Sitzung nur Login-Seite und App-Hülle; Daten gibt es nie ohne Anmeldung
      if (isPublicPath(p) || !p.startsWith("/api/")) return next();
      return res.status(401).json({ error: "Bitte melde dich an.", login: true });
    }
    if (uid !== null) {
      const u = getUser(uid);
      if (!u || !u.active) return res.status(401).json({ error: "Bitte melde dich an.", login: true });
      who = { role: u.role, id: u.id, name: u.name };
    }
  }
  res.locals.who = who;
  if (!p.startsWith("/api/")) return next();
  // Wichtige Änderungen ins Aktivitätsprotokoll, aber nur wenn sie geklappt haben
  const label = auditLabel(req.method, p);
  if (label) res.on("finish", () => { if (res.statusCode < 400) audit(who.name, label.kind, label.text); });
  if (!allowed(who.role, req.method, p)) {
    return res.status(403).json({ error: who.role === "viewer" ? "Als Leser darfst du nur ansehen" : "Dafür fehlt dir die Berechtigung" });
  }
  // Mit welchem LinkedIn-Konto arbeitet die Anfrage?
  const mine = visibleAccounts(who);
  const asked = req.get("x-account");
  let accountId: number;
  const askedId = asked !== undefined && asked !== "" ? Number(asked) : null;
  const askedOk = askedId !== null && Number.isInteger(askedId) && mine.some((a) => a.id === askedId);
  // Die Oberfläche fragt zuerst /api/team/me; eine veraltete Kontowahl darf sie nicht aussperren
  if (askedId !== null && !askedOk && p !== "/api/team/me") {
    return res.status(403).json({ error: "Dieses LinkedIn-Konto ist dir nicht zugewiesen. Bitte frage, ob du es nutzen darfst." });
  }
  if (askedOk) {
    accountId = askedId!;
  } else if (mine.length) {
    accountId = mine.some((a) => a.id === MAIN_ACCOUNT) ? MAIN_ACCOUNT : mine[0].id;
  } else if (p === "/api/team/me") {
    return withAccount(MAIN_ACCOUNT, () => next());
  } else {
    return res.status(403).json({ error: "Dir ist noch kein LinkedIn-Konto zugewiesen. Bitte frage bei der Verwaltung nach." });
  }
  res.locals.accountId = accountId;
  withAccount(accountId, () => next());
}

export const teamRouter = express.Router();
const wrap = (fn: (req: Request, res: Response) => unknown) => (req: Request, res: Response) => {
  try { res.json(fn(req, res) ?? { ok: true }); } catch (e) { res.status(400).json({ error: klartext(e) }); }
};
const idOf = (req: Request) => {
  const n = Number(req.params.id);
  if (!Number.isInteger(n) || n < 1) throw new Error("Dieses Konto gibt es nicht. Bitte lade die Seite neu.");
  return n;
};

teamRouter.get("/me", wrap((_req, res) => {
  const who = whoOf(res);
  return {
    name: who.name, role: who.role, canManage: who.role === "owner",
    canEdit: who.role !== "viewer", canConfigure: who.role === "owner" || who.role === "admin",
    accountId: res.locals.accountId ?? MAIN_ACCOUNT,
    accounts: visibleAccounts(who),
  };
}));

// ---- LinkedIn-Konten (nur Inhaber) ----
teamRouter.get("/accounts", wrap(() => ({
  accounts: db.prepare(
    `SELECT a.*, (SELECT COUNT(*) FROM contacts c WHERE c.account_id = a.id) AS contacts,
            (SELECT COUNT(*) FROM campaigns k WHERE k.account_id = a.id) AS campaigns FROM accounts a ORDER BY a.id`).all(),
})));
teamRouter.post("/accounts", wrap((req) => {
  const name = String(req.body?.name ?? "").trim();
  if (name.length < 2 || name.length > 60) throw new Error("Der Name braucht 2 bis 60 Zeichen. Bitte gib einen passenden Namen ein.");
  if ((db.prepare("SELECT COUNT(*) AS n FROM accounts").get() as { n: number }).n >= 20) throw new Error("Es gibt schon 20 Konten. Bitte entferne ein altes, bevor du ein neues anlegst.");
  return { id: Number(db.prepare("INSERT INTO accounts (name) VALUES (?)").run(name).lastInsertRowid) };
}));
teamRouter.patch("/accounts/:id", wrap((req) => {
  const id = idOf(req);
  if (!db.prepare("SELECT 1 FROM accounts WHERE id = ?").get(id)) throw new Error("Dieses Konto gibt es nicht mehr. Bitte lade die Seite neu.");
  if (req.body?.name !== undefined) {
    const name = String(req.body.name).trim();
    if (name.length < 2 || name.length > 60) throw new Error("Der Name braucht 2 bis 60 Zeichen. Bitte gib einen passenden Namen ein.");
    db.prepare("UPDATE accounts SET name = ? WHERE id = ?").run(name, id);
  }
  if (req.body?.active !== undefined) {
    if (id === MAIN_ACCOUNT && !req.body.active) throw new Error("Das Hauptkonto lässt sich nicht ausschalten.");
    db.prepare("UPDATE accounts SET active = ? WHERE id = ?").run(req.body.active ? 1 : 0, id);
  }
}));

// ---- Team (nur Inhaber) ----
const ROLE_NAME: Record<string, string> = { admin: "Verwalter", member: "Mitarbeiter", viewer: "Leser" };
const nameOf = (id: number) => getUser(id)?.name ?? `Nr. ${id}`;
teamRouter.get("/users", wrap(() => ({ users: listUsers(), invites: listInvites(), roles: ROLE_TEXT })));
teamRouter.post("/users", wrap((req, res) => {
  const id = createUser(req.body ?? {});
  audit(whoOf(res).name, "team", `${nameOf(id)} angelegt (${ROLE_NAME[getUser(id)!.role]})`);
  return { id };
}));
teamRouter.post("/users/invite", wrap((req, res) => {
  const inv = createInvite(req.body ?? {});
  audit(whoOf(res).name, "team", `${inv.name} eingeladen`);
  return { id: inv.id, token: inv.token };
}));
teamRouter.delete("/users/invite/:id", wrap((req, res) => { revokeInvite(idOf(req)); audit(whoOf(res).name, "team", "Einladung zurückgezogen"); }));
teamRouter.patch("/users/:id", wrap((req, res) => {
  const id = idOf(req), b = req.body ?? {}, name = nameOf(id), me = whoOf(res).name;
  updateUser(id, b);
  if (b.role !== undefined) audit(me, "team", `Rolle von ${name} auf ${ROLE_NAME[b.role] ?? b.role} gestellt`);
  if (b.active !== undefined) audit(me, "team", `${name} ${b.active ? "entsperrt" : "gesperrt"}`);
  if (b.accounts !== undefined) audit(me, "team", `Konten von ${name} geändert`);
  if (b.password !== undefined) audit(me, "team", `Neues Passwort für ${name} gesetzt`);
  if (b.name !== undefined) audit(me, "team", `${name} umbenannt`);
}));
teamRouter.delete("/users/:id", wrap((req, res) => { const id = idOf(req), name = nameOf(id); deleteUser(id); audit(whoOf(res).name, "team", `${name} entfernt`); }));
teamRouter.get("/activity", wrap((req) => ({
  items: (() => { const who = typeof req.query.who === "string" && req.query.who ? req.query.who : undefined; return listAudit({ who, limit: 100, noLogins: !who }); })(),
  people: auditWho(),
})));
