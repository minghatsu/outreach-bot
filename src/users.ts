/**
 * Team-Mitglieder mit Rollen. Der Inhaber braucht keinen Eintrag: Er ist der PC selbst
 * und das Handy-Passwort aus den Einstellungen (so läuft jede bestehende Installation unverändert).
 *
 * Rollen:
 *  admin   arbeitet an allen LinkedIn-Konten, aber ohne Schlüssel, Sicherung und Team-Verwaltung
 *  member  arbeitet nur an den zugewiesenen Konten (Kontakte, Kampagnen, Warteschlange)
 *  viewer  sieht nur die zugewiesenen Konten, ändert nichts
 */
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { db } from "./db.ts";

export type Role = "admin" | "member" | "viewer";
export const ROLES: Role[] = ["admin", "member", "viewer"];
export const ROLE_TEXT: Record<Role, string> = {
  admin: "Verwalter: alle Konten, ohne Schlüssel und Team",
  member: "Mitarbeiter: nur zugewiesene Konten, darf bearbeiten",
  viewer: "Leser: nur zugewiesene Konten, nur ansehen",
};
const MIN_PASSWORD = 10;

export interface User { id: number; name: string; role: Role; active: number; created_at: string }

const hash = (pw: string, salt: Buffer) => scryptSync(pw.normalize("NFKC"), salt, 64);

function checkName(name: unknown): string {
  const n = String(name ?? "").trim();
  if (n.length < 2 || n.length > 40) throw new Error("Der Name braucht 2 bis 40 Zeichen. Bitte gib einen passenden Namen ein.");
  if (/[\u0000-\u001f<>"'`\\]/.test(n)) throw new Error("Der Name enthält Zeichen, die nicht erlaubt sind. Bitte nimm nur Buchstaben und Zahlen.");
  if (["inhaber", "automatik"].includes(n.toLowerCase())) throw new Error("Dieser Name ist reserviert. Bitte wähle einen anderen.");
  return n;
}
function checkPassword(pw: unknown): string {
  if (typeof pw !== "string" || pw.length < MIN_PASSWORD) throw new Error(`Das Passwort ist zu kurz. Bitte nimm mindestens ${MIN_PASSWORD} Zeichen.`);
  if (pw.length > 200) throw new Error("Das Passwort ist zu lang. Bitte nimm ein kürzeres.");
  return pw;
}
function checkRole(role: unknown): Role {
  if (!ROLES.includes(role as Role)) throw new Error("Diese Rolle gibt es nicht. Bitte wähle Verwalter, Mitglied oder Leser aus der Liste.");
  return role as Role;
}

export function listUsers(): (User & { accounts: number[] })[] {
  const rows = db.prepare("SELECT id, name, role, active, created_at FROM users ORDER BY id").all() as unknown as User[];
  return rows.map((u) => ({ ...u, accounts: accountIdsOf(u.id) }));
}

export function getUser(id: number): User | null {
  return (db.prepare("SELECT id, name, role, active, created_at FROM users WHERE id = ?").get(id) as unknown as User | undefined) ?? null;
}

export function accountIdsOf(userId: number): number[] {
  return (db.prepare("SELECT account_id FROM user_accounts WHERE user_id = ? ORDER BY account_id").all(userId) as { account_id: number }[]).map((r) => r.account_id);
}

export function setUserAccounts(userId: number, ids: unknown): void {
  if (!Array.isArray(ids) || ids.length > 200) throw new Error("Die Auswahl der LinkedIn-Konten passt nicht. Bitte wähle sie noch einmal aus.");
  const wanted = [...new Set(ids.map(Number))].filter((n) => Number.isInteger(n) && db.prepare("SELECT 1 FROM accounts WHERE id = ?").get(n));
  db.exec("BEGIN");
  try {
    db.prepare("DELETE FROM user_accounts WHERE user_id = ?").run(userId);
    const ins = db.prepare("INSERT INTO user_accounts (user_id, account_id) VALUES (?, ?)");
    for (const a of wanted) ins.run(userId, a);
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
}

export function createUser(b: { name: unknown; password: unknown; role: unknown; accounts?: unknown }): number {
  const name = checkName(b.name), pw = checkPassword(b.password), role = checkRole(b.role);
  if (db.prepare("SELECT 1 FROM users WHERE name = ?").get(name)) throw new Error("Diesen Namen gibt es schon. Bitte wähle einen anderen.");
  const salt = randomBytes(16);
  const r = db.prepare("INSERT INTO users (name, role, salt, hash) VALUES (?, ?, ?, ?)").run(name, role, salt.toString("hex"), hash(pw, salt).toString("hex"));
  const id = Number(r.lastInsertRowid);
  if (b.accounts !== undefined) setUserAccounts(id, b.accounts);
  return id;
}

export function updateUser(id: number, b: { name?: unknown; password?: unknown; role?: unknown; active?: unknown; accounts?: unknown }): void {
  if (!getUser(id)) throw new Error("Dieses Mitglied gibt es nicht mehr. Bitte lade die Seite neu.");
  if (b.name !== undefined) {
    const name = checkName(b.name);
    if (db.prepare("SELECT 1 FROM users WHERE name = ? AND id != ?").get(name, id)) throw new Error("Diesen Namen gibt es schon. Bitte wähle einen anderen.");
    db.prepare("UPDATE users SET name = ? WHERE id = ?").run(name, id);
  }
  if (b.role !== undefined) db.prepare("UPDATE users SET role = ? WHERE id = ?").run(checkRole(b.role), id);
  if (b.active !== undefined) db.prepare("UPDATE users SET active = ? WHERE id = ?").run(b.active ? 1 : 0, id);
  if (b.password !== undefined) {
    const salt = randomBytes(16);
    db.prepare("UPDATE users SET salt = ?, hash = ? WHERE id = ?").run(salt.toString("hex"), hash(checkPassword(b.password), salt).toString("hex"), id);
  }
  if (b.accounts !== undefined) setUserAccounts(id, b.accounts);
  // Rolle, Sperre oder Passwort geändert: alle Geräte dieses Nutzers müssen sich neu anmelden
  if (b.role !== undefined || b.active !== undefined || b.password !== undefined) {
    db.prepare("DELETE FROM remote_sessions WHERE user_id = ?").run(id);
  }
}

export function deleteUser(id: number): void {
  db.prepare("DELETE FROM remote_sessions WHERE user_id = ?").run(id);
  db.prepare("DELETE FROM users WHERE id = ?").run(id);
}

/** Prüft Name und Passwort. Rechnet auch bei unbekanntem Namen, damit die Antwortzeit nichts verrät. */
export function verifyUser(name: unknown, pw: unknown): User | null {
  if (typeof name !== "string" || typeof pw !== "string" || pw.length > 200 || name.length > 80) return null;
  const row = db.prepare("SELECT * FROM users WHERE name = ? AND active = 1").get(name.trim()) as { id: number; salt: string; hash: string } | undefined;
  const salt = row ? Buffer.from(row.salt, "hex") : Buffer.alloc(16);
  const got = hash(pw, salt);
  if (!row) return null;
  const want = Buffer.from(row.hash, "hex");
  return got.length === want.length && timingSafeEqual(got, want) ? getUser(row.id) : null;
}

// ---- Einladungen: Link statt Passwort-Weitergabe ----
// Die eingeladene Person wählt ihr Passwort selbst. Der Link gilt 7 Tage und nur einmal;
// gespeichert wird nur ein Fingerabdruck davon, nie der Link selbst.
const INVITE_DAYS = 7;
const MAX_OPEN_INVITES = 20;
const tokenHash = (t: string) => createHash("sha256").update(t).digest("hex");

db.exec(`
CREATE TABLE IF NOT EXISTS invites (
  id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  accounts_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);
`);

export interface Invite { id: number; name: string; role: Role; expires_at: string }

export function listInvites(): Invite[] {
  db.prepare("DELETE FROM invites WHERE expires_at < datetime('now')").run();
  return db.prepare("SELECT id, name, role, expires_at FROM invites ORDER BY id").all() as unknown as Invite[];
}

export function createInvite(b: { name: unknown; role: unknown; accounts?: unknown }): { id: number; token: string; name: string } {
  const name = checkName(b.name), role = checkRole(b.role);
  if (db.prepare("SELECT 1 FROM users WHERE name = ?").get(name)) throw new Error("Diesen Namen gibt es schon. Bitte wähle einen anderen.");
  if (db.prepare("SELECT 1 FROM invites WHERE name = ? AND expires_at > datetime('now')").get(name)) throw new Error("Für diesen Namen wurde schon eine Einladung verschickt. Bitte gib den ersten Link weiter oder lösche die Einladung.");
  if (listInvites().length >= MAX_OPEN_INVITES) throw new Error(`Es sind schon ${MAX_OPEN_INVITES} Einladungen offen. Bitte lösche eine alte, bevor du eine neue schreibst.`);
  const ids = Array.isArray(b.accounts) ? [...new Set(b.accounts.map(Number))].filter((n) => Number.isInteger(n) && db.prepare("SELECT 1 FROM accounts WHERE id = ?").get(n)) : [];
  const token = randomBytes(32).toString("base64url");
  const r = db.prepare("INSERT INTO invites (token_hash, name, role, accounts_json, expires_at) VALUES (?, ?, ?, ?, datetime('now', ?))")
    .run(tokenHash(token), name, role, JSON.stringify(ids), `+${INVITE_DAYS} days`);
  return { id: Number(r.lastInsertRowid), token, name };
}

export function revokeInvite(id: number): void {
  db.prepare("DELETE FROM invites WHERE id = ?").run(id);
}

function findInvite(token: unknown): { id: number; name: string; role: Role; accounts_json: string } | null {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) return null;
  return (db.prepare("SELECT id, name, role, accounts_json FROM invites WHERE token_hash = ? AND expires_at > datetime('now')").get(tokenHash(token)) as never) ?? null;
}

/** Name und Rolle zur Begrüßung, null bei ungültigem oder abgelaufenem Link. */
export function inviteInfo(token: unknown): { name: string; role: Role } | null {
  const inv = findInvite(token);
  return inv ? { name: inv.name, role: inv.role } : null;
}

/** Legt das Mitglied an und verbraucht den Link. Gibt die neue Nutzernummer zurück. */
export function acceptInvite(token: unknown, password: unknown): User {
  const inv = findInvite(token);
  if (!inv) throw new Error("Der Einladungslink gilt nicht mehr. Bitte lass dir einen neuen Link schicken.");
  const pw = checkPassword(password);
  // Der Server arbeitet Anfragen nacheinander ab (synchron), zwei Annahmen gleichzeitig sind nicht möglich
  const id = createUser({ name: inv.name, password: pw, role: inv.role, accounts: [] });
  try { setUserAccounts(id, JSON.parse(inv.accounts_json)); }
  catch (e) { db.prepare("DELETE FROM users WHERE id = ?").run(id); throw e; } // kein halb angelegtes Mitglied zurücklassen
  db.prepare("DELETE FROM invites WHERE id = ?").run(inv.id);
  return getUser(id)!;
}
