process.env.DATA_DIR = ".test-data/accounts-" + process.pid;
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { createHash } from "node:crypto";
import express from "express";

const { db, setSetting, getSetting, getAccountSetting, setAccountSetting } = await import("./db.ts");
const { withAccount, currentAccountId } = await import("./scope.ts");
const li = await import("./linkedin.ts");
const engine = await import("./engine.ts");
const prot = await import("./protection.ts");
const { canDo, getLimits, usage, dailyQuota } = await import("./limits.ts");
const users = await import("./users.ts");
const team = await import("./team.ts");
const remote = await import("./remote.ts");
assert.match(process.env.DATA_DIR!, /\.test-data/);
after(() => rmSync(process.env.DATA_DIR!, { recursive: true, force: true }));

const calls: string[] = [];
li.__setLinkedInDriver({
  async visitProfile() { return { kind: "done" }; },
  async sendInvite(u: string) { calls.push(`${currentAccountId()}:invite ${u}`); return { kind: "done" }; },
  async withdrawInvite() { return { kind: "done" }; },
  async isConnected() { return { kind: "done", connected: false }; },
  async sendMessage() { return { kind: "done" }; },
  async hasReplied() { return false; },
} as any);

const allDay = { workingHours: { start: 0, end: 24, days: [0, 1, 2, 3, 4, 5, 6] } };
beforeEach(() => {
  for (const t of ["actions", "enrollments", "campaigns", "contacts", "user_accounts", "users", "remote_sessions"]) db.exec(`DELETE FROM ${t}`);
  db.exec("DELETE FROM accounts WHERE id != 1");
  db.exec("DELETE FROM settings WHERE key LIKE 'limits%' OR key LIKE 'pause%' OR key LIKE 'protection%'");
  calls.length = 0;
  setSetting("limits", allDay);
  prot.resetProtectionCache();
});

const addAccount = (name: string) => Number(db.prepare("INSERT INTO accounts (name) VALUES (?)").run(name).lastInsertRowid);
const contact = (n: string, account: number) =>
  Number(db.prepare("INSERT INTO contacts (first_name,last_name,linkedin_url,account_id) VALUES (?,?,?,?)").run(n, "X", `https://www.linkedin.com/in/${n}/`, account).lastInsertRowid);
const campaign = (account: number, steps: unknown[] = [{ type: "invite" }]) =>
  Number(db.prepare("INSERT INTO campaigns (name, steps_json, account_id) VALUES ('T',?,?)").run(JSON.stringify(steps), account).lastInsertRowid);
const enroll = (cid: number, id: number) => db.prepare("INSERT INTO enrollments (campaign_id, contact_id, next_run_at) VALUES (?,?,datetime('now','-1 minutes'))").run(cid, id);

test("Migration: das Hauptkonto gibt es, alte Daten gehören dazu", () => {
  assert.equal((db.prepare("SELECT name FROM accounts WHERE id = 1").get() as any).name, "Hauptkonto");
  const c = contact("alt", 1);
  assert.equal((db.prepare("SELECT account_id FROM contacts WHERE id = ?").get(c) as any).account_id, 1);
  // ohne Angabe gilt das Hauptkonto
  assert.equal(currentAccountId(), 1);
});

test("Einstellungen je Konto getrennt, das Hauptkonto behält den alten Schlüssel", () => {
  const b = addAccount("Zweit");
  withAccount(b, () => setAccountSetting("limits", { ...allDay, daily: { invite: 3 } }));
  assert.equal(withAccount(b, () => getLimits().daily.invite), 3);
  assert.notEqual(getLimits().daily.invite, 3);
  assert.ok(getSetting("limits", null as any), "Hauptkonto: Schlüssel 'limits' unverändert");
  assert.equal(getAccountSetting("limits", null as any)?.workingHours?.end, 24);
});

test("Limits zählen je Konto", () => {
  const b = addAccount("Zweit");
  setAccountSetting("limits", { ...allDay, daily: { invite: 1 }, weekly: { invite: 1 } });
  withAccount(b, () => setAccountSetting("limits", { ...allDay, daily: { invite: 1 }, weekly: { invite: 1 } }));
  db.prepare("INSERT INTO actions (type, ok, account_id) VALUES ('invite', 1, 1)").run();
  assert.equal(canDo("invite"), false, "Hauptkonto ist am Limit");
  assert.equal(withAccount(b, () => canDo("invite")), true, "zweites Konto hat sein eigenes Kontingent");
  assert.equal(withAccount(b, () => usage("invite").today), 0);
});

test("Kontoschutz je Konto: schlechte Quote bremst nur dieses Konto", () => {
  const b = addAccount("Zweit");
  const ago = (d: number) => new Date(Date.now() - d * 86400000).toISOString().replace("T", " ").slice(0, 19);
  for (let i = 0; i < 40; i++) {
    const id = contact("h" + i, b);
    db.prepare("INSERT INTO actions (type, ok, contact_id, detail, at, account_id) VALUES ('invite',1,?,'ohne Notiz',?,?)").run(id, ago(10), b);
  }
  prot.resetProtectionCache();
  assert.equal(withAccount(b, () => prot.inviteFactor()), 0.25);
  assert.equal(prot.inviteFactor(), 1, "Hauptkonto bleibt ungebremst");
  assert.equal(withAccount(b, () => prot.acceptance().sample), 40);
  assert.equal(prot.acceptance().sample, 0);
});

test("Planer arbeitet je Konto nur die eigenen Kampagnen ab; Pause gilt je Konto", async () => {
  const b = addAccount("Zweit");
  const c1 = contact("eins", 1), c2 = contact("zwei", b);
  enroll(campaign(1), c1); enroll(campaign(b), c2);
  withAccount(b, () => setAccountSetting("limits", allDay));
  await withAccount(b, () => engine.tick());
  assert.deepEqual(calls, [`${b}:invite https://www.linkedin.com/in/zwei/`]);
  await engine.tick();
  assert.deepEqual(calls[1], "1:invite https://www.linkedin.com/in/eins/");
  // Pause nur beim zweiten Konto
  const c3 = contact("drei", 1), c4 = contact("vier", b);
  enroll(campaign(1), c3); enroll(campaign(b), c4);
  withAccount(b, () => engine.pause("Captcha"));
  assert.equal(withAccount(b, () => engine.isPaused().paused), true);
  assert.equal(engine.isPaused().paused, false);
  assert.equal(await withAccount(b, () => engine.tick()), false);
  assert.equal(await engine.tick(), true);
  assert.equal(calls.length, 3);
  const logged = db.prepare("SELECT account_id FROM actions WHERE type = 'invite' ORDER BY id").all() as any[];
  assert.deepEqual(logged.map((r) => r.account_id), [b, 1, 1]);
});

test("Rechte: Erlaubnisliste je Rolle", () => {
  const a = team.allowed;
  assert.ok(a("owner", "POST", "/api/keys"));
  assert.ok(!a("admin", "GET", "/api/keys") && !a("admin", "POST", "/api/team/users") && !a("admin", "POST", "/api/backup/restore"));
  assert.ok(a("admin", "POST", "/api/settings") && a("admin", "GET", "/api/reports"));
  // Mitarbeiter: nur Kontakte und Kampagnen, keine Einstellungen, Mails, Schlüssel
  assert.ok(a("member", "GET", "/api/contacts") && a("member", "POST", "/api/campaigns/3/enroll") && a("member", "PATCH", "/api/contacts/4"));
  for (const p of ["/api/settings", "/api/email/test", "/api/keys", "/api/inbox/conversations", "/api/team/users", "/api/reports", "/api/integrations", "/api/finder", "/api/calendar", "/api/ai"]) {
    assert.ok(!a("member", "GET", p), p);
  }
  assert.ok(!a("member", "POST", "/api/settings") && !a("member", "POST", "/api/contacts/merge-duplicates") && !a("member", "POST", "/api/protection"));
  // Leser: nur lesen
  assert.ok(a("viewer", "GET", "/api/campaigns") && !a("viewer", "POST", "/api/campaigns") && !a("viewer", "DELETE", "/api/contacts/1") && !a("viewer", "POST", "/api/pause"));
  // Anmeldung: nur der Inhaber darf alle Geräte abmelden oder das Passwort ändern
  assert.ok(!a("member", "POST", "/api/auth/logout-all") && !a("admin", "POST", "/api/auth/password") && a("member", "POST", "/api/auth/logout"));
});

test("Team-Mitglieder: Anlegen, Anmelden, Sperren", () => {
  const b = addAccount("Zweit");
  const id = users.createUser({ name: "Anna", password: "geheimes-passwort", role: "member", accounts: [b, 999] });
  assert.deepEqual(users.accountIdsOf(id), [b], "unbekannte Konten werden ignoriert");
  assert.equal(users.verifyUser("Anna", "geheimes-passwort")?.id, id);
  assert.equal(users.verifyUser("anna", "geheimes-passwort")?.id, id, "Name ohne Groß-/Kleinschreibung");
  assert.equal(users.verifyUser("Anna", "falsch"), null);
  assert.equal(users.verifyUser("Bernd", "geheimes-passwort"), null);
  assert.throws(() => users.createUser({ name: "Anna", password: "geheimes-passwort2", role: "viewer" }), /gibt es schon/);
  assert.throws(() => users.createUser({ name: "Bob", password: "kurz", role: "viewer" }), /mindestens/);
  assert.throws(() => users.createUser({ name: "Bob", password: "geheimes-passwort", role: "root" }), /Rolle/);
  users.updateUser(id, { active: false });
  assert.equal(users.verifyUser("Anna", "geheimes-passwort"), null);
  const row = db.prepare("SELECT hash, salt FROM users WHERE id = ?").get(id) as any;
  assert.ok(!row.hash.includes("geheim"), "Passwort wird nie im Klartext gespeichert");
});

/** Mini-Server wie ein Fernzugriff: Sitzung über Cookie, Rolle und Konto aus teamAccess. */
async function withServer(fn: (call: (cookie: string | null, method: string, path: string, headers?: Record<string, string>, body?: unknown) => Promise<{ status: number; body: any }>) => Promise<void>) {
  const app = express();
  app.use((_req, res, next) => { res.locals.remote = true; next(); });
  app.use(express.json());
  app.use(team.teamAccess);
  app.use("/api/team", team.teamRouter);
  app.all("/api/contacts", (_req, res) => res.json({ account: currentAccountId() }));
  app.all("/api/keys", (_req, res) => res.json({ secret: true }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as { port: number }).port;
  try {
    await fn(async (cookie, method, path, headers = {}, body = {}) => {
      const r = await fetch(`http://127.0.0.1:${port}${path}`, {
        method, headers: { "content-type": "application/json", ...(cookie ? { cookie: `${remote.SESSION_COOKIE}=${cookie}` } : {}), ...headers },
        body: method === "GET" ? undefined : JSON.stringify(body),
      });
      return { status: r.status, body: await r.json().catch(() => null) };
    });
  } finally { server.close(); }
}
const session = (userId: number | null) => {
  const token = `t${userId ?? "owner"}`.padEnd(43, "x");
  db.prepare("INSERT INTO remote_sessions (token_hash, expires_at, user_id) VALUES (?, datetime('now','+1 day'), ?)")
    .run(createHash("sha256").update(token).digest("hex"), userId);
  return token;
};

test("Zugriff: Konto kommt aus dem Kopf, fremde Konten sind gesperrt", async () => {
  const b = addAccount("Zweit"), c = addAccount("Dritt");
  const anna = users.createUser({ name: "Anna", password: "geheimes-passwort", role: "member", accounts: [b] });
  const lena = users.createUser({ name: "Lena", password: "geheimes-passwort", role: "viewer", accounts: [b] });
  const verw = users.createUser({ name: "Veit", password: "geheimes-passwort", role: "admin" });
  const owner = session(null), tAnna = session(anna), tLena = session(lena), tVeit = session(verw);
  await withServer(async (call) => {
    // Inhaber: Standard Hauptkonto, jedes Konto wählbar
    assert.equal((await call(owner, "GET", "/api/contacts")).body.account, 1);
    assert.equal((await call(owner, "GET", "/api/contacts", { "x-account": String(c) })).body.account, c);
    assert.equal((await call(owner, "GET", "/api/contacts", { "x-account": "999" })).status, 403);
    assert.equal((await call(owner, "GET", "/api/keys")).status, 200);
    // Mitarbeiter: nur das zugewiesene Konto, automatisch gewählt
    assert.equal((await call(tAnna, "GET", "/api/contacts")).body.account, b);
    assert.equal((await call(tAnna, "POST", "/api/contacts", { "x-account": String(b) })).status, 200);
    assert.equal((await call(tAnna, "GET", "/api/contacts", { "x-account": "1" })).status, 403);
    assert.equal((await call(tAnna, "GET", "/api/contacts", { "x-account": String(c) })).status, 403);
    assert.equal((await call(tAnna, "GET", "/api/keys")).status, 403);
    assert.equal((await call(tAnna, "GET", "/api/team/users")).status, 403);
    const me = (await call(tAnna, "GET", "/api/team/me")).body;
    assert.deepEqual(me.accounts.map((a: any) => a.id), [b]);
    assert.equal(me.canManage, false);
    // Leser: lesen ja, schreiben nein
    assert.equal((await call(tLena, "GET", "/api/contacts")).status, 200);
    assert.equal((await call(tLena, "POST", "/api/contacts")).status, 403);
    // Verwalter: alle Konten, aber keine Schlüssel und kein Team
    assert.equal((await call(tVeit, "GET", "/api/contacts", { "x-account": String(c) })).body.account, c);
    assert.equal((await call(tVeit, "GET", "/api/keys")).status, 403);
    assert.equal((await call(tVeit, "GET", "/api/team/users")).status, 403);
    // Inhaber verwaltet das Team
    assert.equal((await call(owner, "GET", "/api/team/users")).body.users.length, 3);
    // Gesperrt: Sitzung wirkt sofort nicht mehr
    users.updateUser(anna, { active: false });
    assert.equal((await call(tAnna, "GET", "/api/contacts")).status, 401);
  });
});

test("Mitarbeiter ohne zugewiesenes Konto sehen nichts", async () => {
  const x = users.createUser({ name: "Leer", password: "geheimes-passwort", role: "member" });
  const tok = session(x);
  await withServer(async (call) => {
    assert.equal((await call(tok, "GET", "/api/contacts")).status, 403);
    assert.equal((await call(tok, "GET", "/api/team/me")).status, 200);
  });
});

test("Konten verwalten: nur Inhaber, Hauptkonto bleibt aktiv", async () => {
  const owner = session(null);
  const verw = session(users.createUser({ name: "Veit", password: "geheimes-passwort", role: "admin" }));
  await withServer(async (call) => {
    assert.equal((await call(owner, "POST", "/api/team/accounts", {}, {})).status, 400, "Name fehlt");
    const made = await call(owner, "POST", "/api/team/accounts", {}, { name: "Firma B" });
    assert.equal(made.status, 200);
    assert.equal((await call(owner, "PATCH", `/api/team/accounts/${made.body.id}`, {}, { active: false })).status, 200);
    assert.equal((await call(owner, "PATCH", "/api/team/accounts/1", {}, { active: false })).status, 400);
    assert.equal((await call(verw, "POST", "/api/team/accounts", {}, { name: "Heimlich" })).status, 403);
    assert.equal((await call(null, "GET", "/api/contacts")).status, 401, "ohne Anmeldung nie Daten");
  });
});

test("Profil-Ordner je Konto", () => {
  const b = addAccount("Zweit");
  assert.match(withAccount(1, () => li.SESSION_FILE()), /linkedin-session\.json$/);
  assert.ok(!withAccount(1, () => li.SESSION_FILE()).replace(process.env.DATA_DIR!, "").includes("accounts"));
  assert.match(withAccount(b, () => li.SESSION_FILE()), new RegExp(`accounts[\\\\/]${b}[\\\\/]linkedin-session\\.json$`));
  assert.ok(dailyQuota);
});

test("Rechteprüfung sieht denselben Pfad wie Express (Groß-/Kleinschreibung, Kodierung, Umwege)", async () => {
  const c = team.canonPath;
  assert.equal(c("/API/Keys/"), "/api/keys");
  assert.equal(c("/api/%6Beys"), "/api/keys");
  assert.ok(!team.allowed("admin", "GET", c("/API/KEYS")));
  assert.ok(team.allowed("admin", "GET", c("/api/contacts/5/export")) && team.allowed("owner", "GET", c("/api/contacts/5/export")));
  assert.ok(!team.allowed("member", "GET", c("/api/contacts/5/export")) && !team.allowed("viewer", "GET", c("/api/contacts/5/EXPORT")));
  assert.ok(!team.allowed("admin", "GET", c("/api/%4Beys")));
  assert.ok(!team.allowed("admin", "GET", c("/api/team/USERS")));
  assert.ok(!team.allowed("member", "GET", c("/api/contacts/../keys")));
  assert.ok(!team.allowed("member", "GET", c("/api//contacts")));
  assert.ok(!team.allowed("member", "GET", c("/api/%zz")));
  assert.ok(team.allowed("member", "GET", c("/API/CONTACTS")));
  assert.ok(!team.allowed("member", "GET", c("/api/contactsx")), "kein Treffer nur am Wortanfang");
  assert.ok(!team.allowed("member", "POST", c("/api/auth/logout-all")));
  assert.ok(team.allowed("owner", "GET", c("/api/%zz")), "der Inhaber darf alles");
  await withServer(async (call) => {
    const verw = session(users.createUser({ name: "Veit", password: "geheimes-passwort", role: "admin" }));
    assert.equal((await call(verw, "GET", "/API/KEYS")).status, 403);
    assert.equal((await call(verw, "GET", "/api/%6Beys")).status, 403);
    assert.equal((await call(verw, "GET", "/api/keys/")).status, 403);
  });
});
