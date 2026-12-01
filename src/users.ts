/**
 * Team-Mitglieder mit Rollen. Der Inhaber braucht keinen Eintrag: Er ist der PC selbst
 * und das Handy-Passwort aus den Einstellungen (so läuft jede bestehende Installation unverändert).
 *
 * Rollen:
 *  admin   arbeitet an allen LinkedIn-Konten, aber ohne Schlüssel, Sicherung und Team-Verwaltung
 *  member  arbeitet nur an den zugewiesenen Konten (Kontakte, Kampagnen, Warteschlange)
 *  viewer  sieht nur die zugewiesenen Konten, ändert nichts
 */
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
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
  if (n.length < 2 || n.length > 40) throw new Error("Der Name braucht 2 bis 40 Zeichen");
  if (/[\u0000-\u001f<>"'`\\]/.test(n)) throw new Error("Der Name enthält unerlaubte Zeichen");
  return n;
}
function checkPassword(pw: unknown): string {
  if (typeof pw !== "string" || pw.length < MIN_PASSWORD) throw new Error(`Das Passwort braucht mindestens ${MIN_PASSWORD} Zeichen`);
  if (pw.length > 200) throw new Error("Das Passwort ist zu lang");
  return pw;
}
function checkRole(role: unknown): Role {
  if (!ROLES.includes(role as Role)) throw new Error("Unbekannte Rolle");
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
  if (!Array.isArray(ids) || ids.length > 200) throw new Error("Konten ungültig");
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
  if (db.prepare("SELECT 1 FROM users WHERE name = ?").get(name)) throw new Error("Diesen Namen gibt es schon");
  const salt = randomBytes(16);
  const r = db.prepare("INSERT INTO users (name, role, salt, hash) VALUES (?, ?, ?, ?)").run(name, role, salt.toString("hex"), hash(pw, salt).toString("hex"));
  const id = Number(r.lastInsertRowid);
  if (b.accounts !== undefined) setUserAccounts(id, b.accounts);
  return id;
}

export function updateUser(id: number, b: { name?: unknown; password?: unknown; role?: unknown; active?: unknown; accounts?: unknown }): void {
  if (!getUser(id)) throw new Error("Nutzer nicht gefunden");
  if (b.name !== undefined) {
    const name = checkName(b.name);
    if (db.prepare("SELECT 1 FROM users WHERE name = ? AND id != ?").get(name, id)) throw new Error("Diesen Namen gibt es schon");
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
