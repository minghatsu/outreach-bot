// Notizen je Kontakt: Trennung der Konten, Rechte, Verlauf und Suche.
process.env.DATA_DIR = ".test-data/notes-" + process.pid;
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { createHash } from "node:crypto";
import express from "express";

const { db } = await import("./db.ts");
const { withAccount } = await import("./scope.ts");
const team = await import("./team.ts");
const users = await import("./users.ts");
const remote = await import("./remote.ts");
const store = await import("./inbox/store.ts");
const { inboxRouter } = await import("./inbox/routes.ts");
const { notesRouter } = await import("./notes.ts");
const { insightsRouter, contactHistory } = await import("./insights/routes.ts");
const { mergeDuplicates } = await import("./merge.ts");
assert.match(process.env.DATA_DIR!, /\.test-data/);
after(() => rmSync(process.env.DATA_DIR!, { recursive: true, force: true }));

let B = 0;
beforeEach(() => {
  for (const t of ["contact_notes", "actions", "inbox_messages", "inbox_conversations", "contacts", "user_accounts", "users", "remote_sessions"]) db.exec(`DELETE FROM ${t}`);
  db.exec("DELETE FROM accounts WHERE id != 1");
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
  app.use(insightsRouter);
  app.use(notesRouter);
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

test("Notizen: anlegen, bearbeiten, löschen mit Zeitstempel und Prüfung der Eingabe", async () => {
  const k = contact("Anna", 1);
  const owner = session(null);
  await withServer(async (call) => {
    assert.equal((await call(owner, "POST", `/api/contacts/${k}/notes`, { body: "   " })).status, 400);
    assert.equal((await call(owner, "POST", `/api/contacts/${k}/notes`, { body: "x".repeat(5001) })).status, 400);
    assert.equal((await call(owner, "POST", `/api/contacts/${k}/notes`, { body: 42 })).status, 400);
    const made = await call(owner, "POST", `/api/contacts/${k}/notes`, { body: "  Hat im Mai Budget  " });
    assert.equal(made.status, 200);
    assert.equal(made.body.note.body, "Hat im Mai Budget", "Leerraum wird gekürzt");
    assert.match(made.body.note.created_at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    const id = made.body.note.id;
    await call(owner, "POST", `/api/contacts/${k}/notes`, { body: "Zweite Notiz" });
    const list = (await call(owner, "GET", `/api/contacts/${k}/notes`)).body.notes;
    assert.deepEqual(list.map((n: any) => n.body), ["Zweite Notiz", "Hat im Mai Budget"], "neueste zuerst");
    const edited = await call(owner, "PATCH", `/api/contacts/${k}/notes/${id}`, { body: "Budget erst im Juni" });
    assert.equal(edited.body.note.body, "Budget erst im Juni");
    assert.equal(edited.body.note.edited, 1, "als bearbeitet gekennzeichnet");
    assert.equal(made.body.note.edited, 0);
    assert.equal((await call(owner, "PATCH", `/api/contacts/${k}/notes/${id}`, { body: "" })).status, 400);
    assert.equal((await call(owner, "DELETE", `/api/contacts/${k}/notes/${id}`)).status, 200);
    assert.equal((await call(owner, "GET", `/api/contacts/${k}/notes`)).body.notes.length, 1);
    assert.equal((await call(owner, "DELETE", `/api/contacts/${k}/notes/${id}`)).status, 400, "schon gelöscht");
    assert.equal((await call(owner, "GET", "/api/contacts/abc/notes")).status, 400);
  });
});

test("Notizen: Konten sind getrennt, fremde Kontakte und Notizen gelten als nicht vorhanden", async () => {
  const a = contact("Anna", 1), b = contact("Bernd", B);
  const owner = session(null);
  await withServer(async (call) => {
    const mine = (await call(owner, "POST", `/api/contacts/${a}/notes`, { body: "geheim A" })).body.note.id;
    await call(owner, "POST", `/api/contacts/${b}/notes`, { body: "geheim B" }, B);
    // Konto B sieht weder den Kontakt noch die Notiz von A
    assert.equal((await call(owner, "GET", `/api/contacts/${a}/notes`, undefined, B)).status, 400);
    assert.equal((await call(owner, "POST", `/api/contacts/${a}/notes`, { body: "Fremd" }, B)).status, 400);
    assert.equal((await call(owner, "PATCH", `/api/contacts/${a}/notes/${mine}`, { body: "gehackt" }, B)).status, 400);
    assert.equal((await call(owner, "DELETE", `/api/contacts/${a}/notes/${mine}`, undefined, B)).status, 400);
    // Eine Notiznummer eines anderen Kontakts im eigenen Konto passt nicht zum Kontakt
    const other = contact("Carla", 1);
    assert.equal((await call(owner, "PATCH", `/api/contacts/${other}/notes/${mine}`, { body: "falscher Kontakt" })).status, 400);
    assert.equal((await call(owner, "GET", `/api/contacts/${a}/notes`)).body.notes[0].body, "geheim A");
    // Suche und Verlauf bleiben im Konto
    assert.deepEqual((await call(owner, "GET", "/api/notes/search?q=geheim")).body.items.map((i: any) => i.contact_id), [a]);
    assert.deepEqual((await call(owner, "GET", "/api/notes/search?q=geheim", undefined, B)).body.items.map((i: any) => i.contact_id), [b]);
    assert.equal((await call(owner, "GET", `/api/contacts/${a}/history`, undefined, B)).body.length, 0);
  });
});

test("Notizen: Leser dürfen nur lesen, Mitarbeiter schreiben nur im eigenen Konto", async () => {
  const a = contact("Anna", B);
  const anna = users.createUser({ name: "Anna", password: "geheimes-passwort", role: "member", accounts: [B] });
  const lena = users.createUser({ name: "Lena", password: "geheimes-passwort", role: "viewer", accounts: [B] });
  const tAnna = session(anna), tLena = session(lena);
  await withServer(async (call) => {
    const made = await call(tAnna, "POST", `/api/contacts/${a}/notes`, { body: "Von Anna" });
    assert.equal(made.status, 200);
    assert.equal(made.body.note.author, "Anna", "Verfasser wird gemerkt");
    const id = made.body.note.id;
    assert.equal((await call(tLena, "GET", `/api/contacts/${a}/notes`)).status, 200);
    assert.equal((await call(tLena, "GET", "/api/notes/search?q=anna")).status, 200);
    assert.equal((await call(tLena, "POST", `/api/contacts/${a}/notes`, { body: "Nein" })).status, 403);
    assert.equal((await call(tLena, "PATCH", `/api/contacts/${a}/notes/${id}`, { body: "Nein" })).status, 403);
    assert.equal((await call(tLena, "DELETE", `/api/contacts/${a}/notes/${id}`)).status, 403);
    assert.equal((await call(tAnna, "GET", `/api/contacts/${a}/notes`, undefined, 1)).status, 403, "Konto 1 ist nicht zugewiesen");
    assert.equal((await call(null, "GET", `/api/contacts/${a}/notes`)).status, 401, "ohne Anmeldung nie Daten");
  });
});

test("Notizen: im Verlauf des Kontakts, in der Inbox-Kontaktkarte, in der Suche und beim Zusammenführen", async () => {
  const k = contact("Anna", 1);
  const owner = session(null);
  db.prepare("INSERT INTO actions (type, contact_id, ok, at) VALUES ('visit', ?, 1, datetime('now', '-2 hours'))").run(k);
  await withServer(async (call) => {
    await call(owner, "POST", `/api/contacts/${k}/notes`, { body: "Rückruf am Montag vereinbart" });
    const h = (await call(owner, "GET", `/api/contacts/${k}/history`)).body as any[];
    assert.deepEqual(h.map((x) => x.type), ["note", "visit"], "Notiz ist neuer als der Besuch");
    assert.equal(h[0].detail, "Rückruf am Montag vereinbart");
    // lange Notizen werden im Verlauf gekürzt
    await call(owner, "POST", `/api/contacts/${k}/notes`, { body: "L".repeat(400) });
    assert.ok((contactHistory(k) as any[])[0].detail.length <= 200);
    // Inbox: Kontaktkarte und Suche
    const c = store.createConversation({ channel: "linkedin", threadKey: "li:n1", contactId: k, name: "Anna Muster" });
    store.addMessage(c.id, { externalId: "n1", direction: "in", senderName: "Anna", body: "Hallo", at: new Date() });
    const detail = (await call(owner, "GET", `/api/inbox/conversations/${c.id}`)).body;
    assert.ok(detail.contact.history.some((x: any) => x.type === "note"));
    assert.equal((await call(owner, "GET", "/api/inbox/conversations?q=r%C3%BCckruf")).body.length, 1, "Suche in der Inbox findet Notizen");
    assert.equal((await call(owner, "GET", "/api/inbox/conversations?q=r%C3%BCckruf", undefined, B)).body.length, 0);
    // Suche: Ausschnitt, ein Treffer je Kontakt, Sonderzeichen wörtlich
    const s = (await call(owner, "GET", "/api/notes/search?q=MONTAG")).body.items;
    assert.equal(s.length, 1);
    assert.match(s[0].snippet, /Montag/);
    assert.deepEqual((await call(owner, "GET", "/api/notes/search?q=%25")).body.items, [], "Prozentzeichen ist kein Platzhalter");
    assert.deepEqual((await call(owner, "GET", "/api/notes/search?q=a")).body.items, [], "zu kurz");
    // Umlaute: groß geschriebene Wörter werden mit kleinem Suchtext gefunden (SQLite lower() kann das nicht)
    const k2 = contact("Bea", 1);
    await call(owner, "POST", `/api/contacts/${k2}/notes`, { body: "Äußerte Interesse. Über Preise sprechen." });
    assert.deepEqual((await call(owner, "GET", `/api/notes/search?q=${encodeURIComponent("äußerte")}`)).body.items.map((i: any) => i.contact_id), [k2]);
    assert.deepEqual((await call(owner, "GET", `/api/notes/search?q=${encodeURIComponent("ÜBER")}`)).body.items.map((i: any) => i.contact_id), [k2]);
    const c2 = store.createConversation({ channel: "linkedin", threadKey: "li:n2", contactId: k2, name: "Bea Muster" });
    store.addMessage(c2.id, { externalId: "n2", direction: "in", senderName: "Bea", body: "Hi", at: new Date() });
    assert.equal((await call(owner, "GET", `/api/inbox/conversations?q=${encodeURIComponent("äußerte")}`)).body.length, 1, "Inbox-Suche mit Umlaut in der Notiz");
  });
  // Zusammenführen: Notizen ziehen mit zum bleibenden Kontakt
  const wax = Number(db.prepare("INSERT INTO contacts (first_name, last_name, company, linkedin_url, source) VALUES ('Dora', 'Zwei', 'ACME', 'https://www.linkedin.com/in/dora', 'waalaxy')").run().lastInsertRowid);
  const old = Number(db.prepare("INSERT INTO contacts (first_name, last_name, company, linkedin_url) VALUES ('Dora', 'Zwei', 'ACME', 'https://www.linkedin.com/in/ACoAAB123')").run().lastInsertRowid);
  db.prepare("INSERT INTO contact_notes (account_id, contact_id, body) VALUES (1, ?, 'Alte Notiz')").run(old);
  assert.equal(mergeDuplicates().merged, 1);
  assert.deepEqual((db.prepare("SELECT body FROM contact_notes WHERE contact_id = ?").all(wax) as any[]).map((r) => r.body), ["Alte Notiz"]);
  // Konten bleiben getrennt: ein gleichnamiger Kontakt aus einem anderen Konto wird nie zusammengeführt, die Notiz bleibt im eigenen Konto
  const otherAcc = Number(db.prepare("INSERT INTO contacts (first_name, last_name, company, linkedin_url, source, account_id) VALUES ('Eva', 'Drei', 'X', 'https://www.linkedin.com/in/eva', 'waalaxy', ?)").run(B).lastInsertRowid);
  const oldEva = Number(db.prepare("INSERT INTO contacts (first_name, last_name, company, linkedin_url) VALUES ('Eva', 'Drei', 'X', 'https://www.linkedin.com/in/ACoAAEVA')").run().lastInsertRowid);
  db.prepare("INSERT INTO contact_notes (account_id, contact_id, body) VALUES (1, ?, 'Eva-Notiz')").run(oldEva);
  mergeDuplicates();
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM contact_notes WHERE contact_id = ?").get(otherAcc) as any).n, 0);
  assert.equal((db.prepare("SELECT account_id FROM contact_notes WHERE contact_id = ?").get(oldEva) as any).account_id, 1);
});

test("Notizen: werden mit dem Kontakt gelöscht", () => {
  const k = contact("Anna", 1);
  db.prepare("INSERT INTO contact_notes (account_id, contact_id, body) VALUES (1, ?, 'x')").run(k);
  db.prepare("DELETE FROM contacts WHERE id = ?").run(k);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM contact_notes").get() as any).n, 0);
});
