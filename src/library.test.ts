// Vorlagen-Bibliothek: Trennung der Konten, Rechte, Platzhalter und Einfügen in der Inbox.
process.env.DATA_DIR = ".test-data/library-" + process.pid;
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { createHash } from "node:crypto";
import express from "express";

const { db, setSetting } = await import("./db.ts");
const { withAccount } = await import("./scope.ts");
const team = await import("./team.ts");
const users = await import("./users.ts");
const remote = await import("./remote.ts");
const store = await import("./inbox/store.ts");
const { inboxRouter } = await import("./inbox/routes.ts");
const { notesRouter } = await import("./notes.ts");
const { libraryRouter, renderTemplate, mailTemplates, saveMailTemplates } = await import("./library.ts");
assert.match(process.env.DATA_DIR!, /\.test-data/);
after(() => rmSync(process.env.DATA_DIR!, { recursive: true, force: true }));

let B = 0;
beforeEach(() => {
  for (const t of ["message_templates", "actions", "inbox_messages", "inbox_conversations", "contacts", "user_accounts", "users", "remote_sessions"]) db.exec(`DELETE FROM ${t}`);
  db.exec("DELETE FROM accounts WHERE id != 1");
  db.exec("DELETE FROM settings WHERE key IN ('mailTemplates', 'templatesImported')");
  setSetting("templatesImported", true);
  B = Number(db.prepare("INSERT INTO accounts (name) VALUES ('Zweit')").run().lastInsertRowid);
});

const contact = (first: string, account: number) =>
  Number(db.prepare("INSERT INTO contacts (first_name, last_name, company, position, linkedin_url, account_id) VALUES (?, 'Muster', 'ACME', 'Leiterin', ?, ?)")
    .run(first, `https://www.linkedin.com/in/${first}-${account}/`, account).lastInsertRowid);

/** Mini-Server wie ein Fernzugriff: Sitzung über Cookie, Rolle und Konto aus teamAccess. */
async function withServer(fn: (call: Call) => Promise<void>) {
  const app = express();
  app.use((_req, res, next) => { res.locals.remote = true; next(); });
  app.use(express.json());
  app.use(team.teamAccess);
  app.use("/api/inbox", inboxRouter);
  app.use(notesRouter);
  app.use(libraryRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as { port: number }).port;
  try {
    await fn(async (cookie, method, path, body, account) => {
      const r = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: { "content-type": "application/json", ...(cookie ? { cookie: `${remote.SESSION_COOKIE}=${cookie}` } : {}), ...(account ? { "x-account": String(account) } : {}) },
        body: method === "GET" || body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: r.status, body: await r.json().catch(() => null) };
    });
  } finally { server.close(); }
}
type Call = (cookie: string | null, method: string, path: string, body?: unknown, account?: number) => Promise<{ status: number; body: any }>;
const session = (userId: number | null) => {
  const token = `t${userId ?? "owner"}`.padEnd(43, "x");
  db.prepare("INSERT INTO remote_sessions (token_hash, expires_at, user_id) VALUES (?, datetime('now','+1 day'), ?)")
    .run(createHash("sha256").update(token).digest("hex"), userId);
  return token;
};

test("Vorlagen: speichern, umbenennen, löschen, eindeutiger Name je Konto", async () => {
  const owner = session(null);
  await withServer(async (call) => {
    assert.equal((await call(owner, "POST", "/api/templates", { name: "", body: "x" })).status, 400);
    assert.equal((await call(owner, "POST", "/api/templates", { name: "A", body: "" })).status, 400);
    assert.equal((await call(owner, "POST", "/api/templates", { name: "n".repeat(81), body: "x" })).status, 400);
    assert.equal((await call(owner, "POST", "/api/templates", { name: "A", body: "x".repeat(8001) })).status, 400);
    const t = await call(owner, "POST", "/api/templates", { name: "  Erstkontakt ", subject: " Kurze Frage ", body: "Hallo {{Vorname}}" });
    assert.equal(t.status, 200);
    assert.equal(t.body.template.name, "Erstkontakt");
    assert.equal(t.body.template.subject, "Kurze Frage");
    const id = t.body.template.id;
    assert.equal((await call(owner, "POST", "/api/templates", { name: "ERSTKONTAKT", body: "Doppelt" })).status, 400, "Name gilt ohne Groß-/Kleinschreibung");
    // dasselbe Wort in einem anderen Konto ist erlaubt
    assert.equal((await call(owner, "POST", "/api/templates", { name: "Erstkontakt", body: "Hi" }, B)).status, 200);
    await call(owner, "POST", "/api/templates", { name: "Absage", body: "Schade" });
    assert.deepEqual((await call(owner, "GET", "/api/templates")).body.templates.map((x: any) => x.name), ["Absage", "Erstkontakt"], "nach Name sortiert");
    const ren = await call(owner, "PATCH", `/api/templates/${id}`, { name: "Erster Kontakt" });
    assert.equal(ren.body.template.name, "Erster Kontakt");
    assert.equal(ren.body.template.body, "Hallo {{Vorname}}", "Text bleibt beim Umbenennen");
    assert.equal((await call(owner, "PATCH", `/api/templates/${id}`, { name: "absage" })).status, 400);
    assert.equal((await call(owner, "PATCH", `/api/templates/${id}`, { body: "  " })).status, 400);
    assert.equal((await call(owner, "DELETE", `/api/templates/${id}`)).status, 200);
    assert.equal((await call(owner, "DELETE", `/api/templates/${id}`)).status, 400);
    assert.equal((await call(owner, "GET", "/api/templates")).body.templates.length, 1);
  });
});

test("Vorlagen: Konten sind getrennt, Leser dürfen nur lesen", async () => {
  const owner = session(null);
  const lena = users.createUser({ name: "Lena", password: "geheimes-passwort", role: "viewer", accounts: [B] });
  const anna = users.createUser({ name: "Anna", password: "geheimes-passwort", role: "member", accounts: [B] });
  const tLena = session(lena), tAnna = session(anna);
  await withServer(async (call) => {
    const mine = (await call(owner, "POST", "/api/templates", { name: "Nur A", body: "A" })).body.template.id;
    const theirs = (await call(owner, "POST", "/api/templates", { name: "Nur B", body: "B" }, B)).body.template.id;
    assert.deepEqual((await call(owner, "GET", "/api/templates")).body.templates.map((x: any) => x.name), ["Nur A"]);
    assert.deepEqual((await call(owner, "GET", "/api/templates", undefined, B)).body.templates.map((x: any) => x.name), ["Nur B"]);
    // fremde Vorlage weder ändern noch löschen
    assert.equal((await call(owner, "PATCH", `/api/templates/${mine}`, { name: "Gehackt" }, B)).status, 400);
    assert.equal((await call(owner, "DELETE", `/api/templates/${mine}`, undefined, B)).status, 400);
    assert.equal((await call(owner, "GET", "/api/templates")).body.templates[0].name, "Nur A");
    // Leser: lesen ja, schreiben nein
    assert.equal((await call(tLena, "GET", "/api/templates")).body.templates.length, 1);
    assert.equal((await call(tLena, "POST", "/api/templates", { name: "X", body: "x" })).status, 403);
    assert.equal((await call(tLena, "PATCH", `/api/templates/${theirs}`, { name: "X" })).status, 403);
    assert.equal((await call(tLena, "DELETE", `/api/templates/${theirs}`)).status, 403);
    // Mitarbeiter: Vorlagen im Editor ja, die Inbox bleibt zu
    assert.equal((await call(tAnna, "POST", "/api/templates", { name: "Von Anna", body: "x" })).status, 200);
    assert.equal((await call(tAnna, "POST", "/api/inbox/conversations/1/template", { templateId: theirs })).status, 403);
  });
});

test("Vorlagen: Platzhalter wie in der Sequenz, Einfügen in der Inbox mit den Angaben der Person", async () => {
  const t = { subject: "Frage an {{Firma}}", body: "{Hallo|Hallo} {{Vorname}} {{nachname}}, du bist {{Position}} bei {{Firma}}. {{Unbekannt}}Gruß" };
  assert.deepEqual(renderTemplate(t, { first_name: "Anna", last_name: "Weber", company: "Nordlicht", position: "Chefin" }),
    { subject: "Frage an Nordlicht", text: "Hallo Anna Weber, du bist Chefin bei Nordlicht. Gruß" });
  assert.equal(renderTemplate({ subject: "", body: "Hi {{Vorname}}!" }, { fullName: "Mara Schulz" }).text, "Hi Mara!", "Vorname aus dem Namen der Unterhaltung");
  const k = contact("Anna", 1);
  const c = store.createConversation({ channel: "linkedin", threadKey: "li:t1", contactId: k, name: "Anna Muster" });
  const c2 = store.createConversation({ channel: "linkedin", threadKey: "li:t2", contactId: null, name: "Mara Schulz Online-Status: online" });
  const cB = withAccount(B, () => store.createConversation({ channel: "linkedin", threadKey: "li:t3@a" + B, contactId: null, name: "Bernd" }));
  const owner = session(null);
  await withServer(async (call) => {
    const tid = (await call(owner, "POST", "/api/templates", { name: "Gruß", subject: "Hallo {{Firma}}", body: "Hi {{Vorname}} von {{Firma}}" })).body.template.id;
    const r = await call(owner, "POST", `/api/inbox/conversations/${c.id}/template`, { templateId: tid });
    assert.deepEqual(r.body, { subject: "Hallo ACME", text: "Hi Anna von ACME" });
    assert.equal((await call(owner, "POST", `/api/inbox/conversations/${c2.id}/template`, { templateId: tid })).body.text, "Hi Mara von", "ohne Kontakt hilft der Name");
    assert.equal((await call(owner, "POST", `/api/inbox/conversations/${c.id}/template`, { templateId: 9999 })).status, 400);
    assert.equal((await call(owner, "POST", `/api/inbox/conversations/${c.id}/template`, {})).status, 400);
    // fremde Unterhaltung und fremde Vorlage
    assert.equal((await call(owner, "POST", `/api/inbox/conversations/${cB.id}/template`, { templateId: tid })).status, 400);
    assert.equal((await call(owner, "POST", `/api/inbox/conversations/${c.id}/template`, { templateId: tid }, B)).status, 400);
  });
});

test("Vorlagen aus dem Mailprogramm werden einmalig ins Hauptkonto übernommen", async () => {
  db.exec("DELETE FROM settings WHERE key = 'templatesImported'");
  setSetting("mailTemplates", [{ name: "Alt eins", subject: "Betreff", text: "Hallo {{Vorname}}" }, { name: "", text: "ohne Namen" }, { name: "Leer", text: "" },
    { name: "Lang", subject: "s".repeat(250), text: "t".repeat(9000) }]);
  const owner = session(null);
  await withServer(async (call) => {
    // ein anderes Konto bekommt sie nicht
    assert.deepEqual((await call(owner, "GET", "/api/templates", undefined, B)).body.templates, []);
    const first = (await call(owner, "GET", "/api/templates")).body.templates;
    assert.deepEqual(first.map((t: any) => t.name), ["Alt eins", "Lang"]);
    assert.deepEqual([first[1].subject.length, first[1].body.length], [200, 8000], "zu Langes wird gekürzt statt verworfen");
    await call(owner, "DELETE", `/api/templates/${first[0].id}`);
    assert.deepEqual((await call(owner, "GET", "/api/templates")).body.templates.map((t: any) => t.name), ["Lang"], "nicht noch einmal");
  });
});

test("Mailprogramm und Bibliothek teilen dieselben Vorlagen, je Konto getrennt", () => {
  saveMailTemplates([{ name: "Gruß", subject: "Hallo", text: "Hi {{Vorname}}" }, { name: "gruß", text: "doppelt" }, { name: "Leer", text: "" }, { name: "", text: "x" }]);
  assert.deepEqual(mailTemplates(), [{ name: "Gruß", subject: "Hallo", text: "Hi {{Vorname}}" }]);
  assert.deepEqual(withAccount(B, () => mailTemplates()), [], "anderes Konto sieht sie nicht");
  withAccount(B, () => saveMailTemplates([{ name: "Nur B", text: "b" }]));
  assert.deepEqual(mailTemplates().map((t) => t.name), ["Gruß"], "Speichern in B ändert A nicht");
  saveMailTemplates([]);
  assert.deepEqual(mailTemplates(), [], "leere Liste löscht alle");
});
