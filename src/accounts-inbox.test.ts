// Inbox, Kalender und Berichte je LinkedIn-Konto: Daten von Konto A dürfen bei Konto B nie erscheinen.
process.env.DATA_DIR = ".test-data/accounts-inbox-" + process.pid;
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import express from "express";
import { emitNewInbound } from "./events.ts";

const { db, getSetting, setAccountSetting } = await import("./db.ts");
const { withAccount } = await import("./scope.ts");
const store = await import("./inbox/store.ts");
const { importEmail } = await import("./inbox/email-sync.ts");
const { importThread } = await import("./inbox/linkedin-sync.ts");
const { inboxSettings, saveInboxSettings } = await import("./inbox/sync.ts");
const cal = await import("./calendar/store.ts");
const rep = await import("./reports/report.ts");
const team = await import("./team.ts");
const { inboxRouter } = await import("./inbox/routes.ts");
const { calendarRouter } = await import("./calendar/routes.ts");
const { reportsRouter } = await import("./reports/routes.ts");
const { insightsRouter, insights } = await import("./insights/routes.ts");
const { mobileRouter } = await import("./mobile/routes.ts");
const { totalUnread } = await import("./inbox/routes.ts");
assert.match(process.env.DATA_DIR!, /\.test-data/);
after(() => rmSync(process.env.DATA_DIR!, { recursive: true, force: true }));

const A = 1;
let B = 0;
beforeEach(() => {
  for (const t of ["actions", "enrollments", "campaigns", "contacts", "inbox_messages", "inbox_conversations", "appointments", "weekly_reports"]) db.exec(`DELETE FROM ${t}`);
  db.exec("DELETE FROM accounts WHERE id != 1");
  db.exec("DELETE FROM settings WHERE key LIKE 'inbox%' OR key LIKE 'calendar%'");
  B = Number(db.prepare("INSERT INTO accounts (name) VALUES ('Zweit')").run().lastInsertRowid);
});

const contact = (first: string, account: number, extra: { email?: string; li?: string } = {}) =>
  Number(db.prepare("INSERT INTO contacts (first_name, last_name, email, linkedin_url, account_id) VALUES (?, 'X', ?, ?, ?)")
    .run(first, extra.email ?? null, extra.li ?? null, account).lastInsertRowid);
const conv = (key: string, account: number, name = key) =>
  withAccount(account, () => {
    const c = store.createConversation({ channel: "linkedin", threadKey: key, contactId: null, name });
    store.addMessage(c.id, { externalId: `m:${key}`, direction: "in", senderName: name, body: `Hallo von ${name}`, at: new Date() });
    return c;
  });

test("Inbox: Unterhaltungen, Zähler und Tags sind je Konto getrennt", () => {
  const a = conv("li:a1", A, "Anna");
  const b = conv("li:b1@a" + B, B, "Bernd");
  assert.deepEqual(store.listConversations().map((c: any) => c.id), [a.id]);
  assert.deepEqual(withAccount(B, () => store.listConversations()).map((c: any) => c.id), [b.id]);
  assert.equal(store.unreadCount(), 1);
  assert.equal(withAccount(B, () => store.unreadCount("linkedin")), 1);
  // Lesen im Konto B lässt die Zähler von A unberührt
  withAccount(B, () => store.markRead(b.id));
  assert.equal(withAccount(B, () => store.unreadCount()), 0);
  assert.equal(store.unreadCount(), 1);
  // Zugriff per Nummer: fremde Unterhaltung gilt als nicht vorhanden
  assert.equal(store.getConversationInScope(a.id)?.id, a.id);
  assert.equal(withAccount(B, () => store.getConversationInScope(a.id)), undefined);
  contact("Tagger", A);
  db.prepare("UPDATE contacts SET tags = 'vip' WHERE account_id = ?").run(A);
  assert.deepEqual(store.allTags(), ["vip"]);
  assert.deepEqual(withAccount(B, () => store.allTags()), []);
});

test("Inbox: LinkedIn-Abruf je Konto, dieselbe Unterhaltung in zwei Konten fällt nicht zusammen", () => {
  const thread = { name: "Carla Test", profileUrl: "https://www.linkedin.com/in/carla-test/", seen: false, messages: [{ sender: "Carla Test", text: "Hi", dayLabel: "Heute", timeLabel: "10:00" }] } as any;
  const sum = { threadId: "T1", url: "https://www.linkedin.com/messaging/thread/T1/", name: "Carla Test", preview: "Hi", timeLabel: "10:00" };
  assert.equal(importThread(sum, thread, "Ich"), 1);
  assert.equal(withAccount(B, () => importThread(sum, thread, "Ich")), 1);
  const rows = db.prepare("SELECT thread_key, account_id FROM inbox_conversations ORDER BY id").all() as any[];
  assert.deepEqual(rows.map((r) => [r.thread_key, r.account_id]), [["li:T1", A], [`li:T1@a${B}`, B]]);
  assert.equal(store.listConversations().length, 1);
  assert.equal(withAccount(B, () => store.listConversations()).length, 1);
  assert.equal(store.liThreadId(`li:T1@a${B}`), "T1");
});

test("Inbox: Kontakte aus der Unterhaltung entstehen im richtigen Konto, eine Person gehört nur einem Konto", () => {
  const url = "https://www.linkedin.com/in/dora-eins/";
  const mine = contact("Dora", A, { li: url });
  const thread = { name: "Dora Eins", profileUrl: url, seen: false, messages: [{ sender: "Dora Eins", text: "Hi", dayLabel: "Heute", timeLabel: "10:00" }] } as any;
  withAccount(B, () => importThread({ threadId: "D1", url: "https://www.linkedin.com/messaging/thread/D1/", name: "Dora Eins", preview: "Hi", timeLabel: "10:00" }, thread, "Ich"));
  const c = db.prepare("SELECT contact_id FROM inbox_conversations WHERE account_id = ?").get(B) as any;
  assert.equal(c.contact_id, null, "Kontakt von Konto A wird nicht in Konto B verknüpft");
  assert.equal((db.prepare("SELECT account_id FROM contacts WHERE id = ?").get(mine) as any).account_id, A);
});

test("Mail: Postfächer sind gemeinsam, die Mail gehört zum Konto des passenden Kontakts, sonst zum Hauptkonto", async () => {
  contact("Bernd", B, { email: "bernd@kunde.de" });
  const mail = (from: string, id: string, reply = "") => Buffer.from(`MIME-Version: 1.0\r\nContent-Type: text/plain\r\n${reply ? `In-Reply-To: <${reply}@x>\r\nReferences: <${reply}@x>\r\n` : ""}From: ${from}\r\nTo: me@firma.de\r\nSubject: Frage\r\nMessage-ID: <${id}@x>\r\nDate: Fri, 20 Nov 2026 10:00:00 +0100\r\n\r\nHallo`);
  const ctx = { account: "me@firma.de", ownAddresses: ["me@firma.de"], fallbackKey: "1" };
  await importEmail(mail("Bernd <bernd@kunde.de>", "m1"), ctx);
  await importEmail(mail("Fremd <fremd@wo.de>", "m2"), { ...ctx, fallbackKey: "2" });
  assert.deepEqual(withAccount(B, () => store.listConversations()).map((c: any) => c.counterpart_address), ["bernd@kunde.de"]);
  assert.deepEqual(store.listConversations().map((c: any) => c.counterpart_address), ["fremd@wo.de"]);
  // Kontakt wird später angelegt: die Unterhaltung wandert zu seinem Konto
  contact("Fremd", B, { email: "fremd@wo.de" });
  await importEmail(mail("Fremd <fremd@wo.de>", "m3", "m2"), { ...ctx, fallbackKey: "3" });
  assert.equal(store.listConversations().length, 0);
  assert.equal(withAccount(B, () => store.listConversations()).length, 2);
});

test("Inbox: Abrufstatus und Schalter je Konto, E-Mail gemeinsam", () => {
  withAccount(B, () => store.setSyncStatus("linkedin", { error: "nur B", imported: 7 }));
  store.setSyncStatus("email", { imported: 3 });
  assert.equal(store.syncStatus().linkedin.error, null);
  assert.equal(withAccount(B, () => store.syncStatus().linkedin.error), "nur B");
  assert.equal(withAccount(B, () => store.syncStatus().email.imported), 3, "E-Mail-Stand ist für alle gleich");
  withAccount(B, () => saveInboxSettings({ email: true, linkedin: false }));
  assert.equal(withAccount(B, () => inboxSettings().linkedin), false);
  assert.equal(inboxSettings().linkedin, true, "Hauptkonto bleibt an");
});

test("Kalender: Termine, Anfragen, Einstellungen und Verknüpfungen je Konto", () => {
  const ta = cal.create({ title: "Termin A", starts_at: "2099-01-01 10:00:00" });
  const tb = withAccount(B, () => cal.create({ title: "Termin B", starts_at: "2099-01-01 11:00:00" }));
  withAccount(B, () => cal.create({ title: "Anfrage B", status: "request" }));
  const range = ["2099-01-01 00:00:00", "2099-01-02 00:00:00"] as const;
  assert.deepEqual(cal.list(...range).map((x) => x.title), ["Termin A"]);
  assert.deepEqual(withAccount(B, () => cal.list(...range)).map((x) => x.title).sort(), ["Anfrage B", "Termin B"]);
  assert.equal(cal.openRequests(), 0);
  assert.equal(withAccount(B, () => cal.openRequests()), 1);
  assert.deepEqual(cal.upcoming().map((x) => x.title), ["Termin A"]);
  assert.deepEqual(withAccount(B, () => cal.upcoming()).map((x) => x.title), ["Termin B"]);
  // fremde Termine lassen sich weder lesen noch ändern noch löschen
  assert.equal(cal.get(tb.id), undefined);
  assert.throws(() => cal.update(tb.id, { title: "Hack" }), /gibt es nicht mehr/);
  cal.remove(tb.id);
  assert.equal(withAccount(B, () => cal.get(tb.id))?.title, "Termin B");
  assert.equal(withAccount(B, () => cal.get(ta.id)), undefined);
  // Kontakte und Unterhaltungen anderer Konten werden nicht verknüpft
  const foreign = contact("Fremd", A);
  const t = withAccount(B, () => cal.create({ title: "x", starts_at: "2099-01-01 12:00:00", contact_id: foreign, conversation_id: conv("li:zz", A).id }));
  assert.equal(t.contact_id, null);
  assert.equal(t.conversation_id, null);
  assert.equal(t.linked_name, null);
  // Einstellungen je Konto (Hauptkonto: alter Schlüssel)
  setAccountSetting("calendarMeetingLink", "https://meet.google.com/aaa-aaaa-aaa");
  assert.equal(cal.create({ title: "m", starts_at: "2099-01-01 13:00:00" }).link, "https://meet.google.com/aaa-aaaa-aaa");
  assert.match(withAccount(B, () => cal.create({ title: "m", starts_at: "2099-01-01 14:00:00" }).link), /meet\.jit\.si/);
  assert.equal(getSetting("calendarMeetingLink", ""), "https://meet.google.com/aaa-aaaa-aaa");
});

test("Berichte: Zahlen, Kampagnenvergleich und Wochenberichte je Konto", async () => {
  const mk = (account: number, name: string) => Number(db.prepare("INSERT INTO campaigns (name, steps_json, account_id) VALUES (?, '[]', ?)").run(name, account).lastInsertRowid);
  const ca = mk(A, "Kampagne A"), cb = mk(B, "Kampagne B");
  const act = (account: number, type: string, ok: number, camp: number, c: number, detail = "") =>
    db.prepare("INSERT INTO actions (type, ok, detail, campaign_id, contact_id, account_id) VALUES (?, ?, ?, ?, ?, ?)").run(type, ok, detail, camp, c, account);
  const ka = contact("A1", A), kb = contact("B1", B), kb2 = contact("B2", B);
  act(A, "invite", 1, ca, ka);
  act(B, "invite", 1, cb, kb); act(B, "invite", 1, cb, kb2); act(B, "message", 0, cb, kb, "Fehler nur bei B");
  withAccount(B, () => cal.create({ title: "Termin B", starts_at: "2099-01-01 11:00:00" }));
  const day = rep.dayKey(new Date());
  assert.equal(rep.metrics(day, day).sent.invite, 1);
  assert.equal(withAccount(B, () => rep.metrics(day, day)).sent.invite, 2);
  assert.equal(rep.metrics(day, day).errors, 0);
  assert.equal(withAccount(B, () => rep.metrics(day, day)).errors, 1);
  assert.equal(rep.metrics(day, day).appointments, 0);
  assert.equal(withAccount(B, () => rep.metrics(day, day)).appointments, 1);
  assert.deepEqual(rep.compare(day, day).map((c) => c.name), ["Kampagne A"]);
  assert.deepEqual(withAccount(B, () => rep.compare(day, day)).map((c) => c.name), ["Kampagne B"]);
  assert.deepEqual(rep.buildWeek(rep.mondayOf()).errors, []);
  assert.equal(withAccount(B, () => rep.buildWeek(rep.mondayOf())).errors[0].detail, "Fehler nur bei B");
  assert.equal(insights(7).sent.invite, 1);
  assert.equal(withAccount(B, () => insights(7)).sent.invite, 2);
  // Wochenberichte werden je Konto gespeichert (gleiche Woche, zwei Konten)
  const now = new Date(2026, 11, 8, 9, 0);
  await rep.ensureWeeklyReport(now, false);
  await withAccount(B, () => rep.ensureWeeklyReport(now, false));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM weekly_reports").get()!.n, 2);
  assert.equal(rep.storedWeeks().length, 1);
  assert.equal(withAccount(B, () => rep.storedWeeks()).length, 1);
  assert.equal(await rep.ensureWeeklyReport(now, false), null, "nicht doppelt");
});

// ---- über HTTP: Konto aus dem Kopf X-Account, Rollen ----
const app = express();
app.use(express.json());
app.use(team.teamAccess);
app.use("/api/inbox", inboxRouter);
app.use("/api/calendar", calendarRouter);
app.use("/api/m", mobileRouter);
app.use(insightsRouter);
app.use(reportsRouter);
const server = app.listen(0);
after(() => server.close());
const port = () => (server.address() as { port: number }).port;
const call = async (method: string, path: string, account?: number, body?: unknown) => {
  const r = await fetch(`http://localhost:${port()}${path}`, {
    method, headers: { "content-type": "application/json", ...(account ? { "x-account": String(account) } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
};

test("Routen: Inbox, Kalender und Berichte zeigen nur das gewählte Konto", async () => {
  const a = conv("li:ra", A, "Anna"), b = conv("li:rb@a" + B, B, "Bernd");
  const ids = async (acc?: number) => (await call("GET", "/api/inbox/conversations", acc)).body.map((c: any) => c.id);
  assert.deepEqual(await ids(), [a.id]);
  assert.deepEqual(await ids(B), [b.id]);
  assert.equal((await call("GET", `/api/inbox/conversations/${a.id}`, B)).status, 400);
  assert.equal((await call("POST", `/api/inbox/conversations/${a.id}/archive`, B, {})).status, 400);
  assert.equal((await call("POST", `/api/inbox/conversations/${a.id}/reply`, B, { text: "x" })).status, 400);
  assert.equal((await call("GET", "/api/inbox/status", B)).body.unread, 1);
  assert.equal((await call("GET", "/api/inbox/status")).body.unread, 1);
  assert.equal((await call("GET", "/api/m/notify?after=0", B)).body.items[0].conversation_id, b.id);
  assert.equal((await call("GET", "/api/m/notify?after=0")).body.items.length, 1);
  assert.equal((await call("GET", "/api/m/notify?after=0", B)).body.unread, 1);
  assert.equal((await call("GET", `/api/inbox/conversations/${b.id}`, B)).status, 200);

  const range = "from=2099-01-01%2000:00:00&to=2099-01-02%2000:00:00";
  const t = (await call("POST", "/api/calendar", B, { title: "Nur B", starts_at: "2099-01-01 10:00:00" })).body;
  assert.equal((await call("GET", `/api/calendar?${range}`)).body.items.length, 0);
  assert.equal((await call("GET", `/api/calendar?${range}`, B)).body.items.length, 1);
  assert.equal((await call("PUT", `/api/calendar/${t.id}`, A, { title: "Hack" })).status, 400);
  await call("DELETE", `/api/calendar/${t.id}`, A);
  assert.equal((await call("GET", `/api/calendar?${range}`, B)).body.items.length, 1);

  db.prepare("INSERT INTO actions (type, ok, account_id) VALUES ('invite', 1, ?)").run(B);
  assert.equal((await call("GET", "/api/reports/week")).body.current.sent.invite, 0);
  assert.equal((await call("GET", "/api/reports/week", B)).body.current.sent.invite, 1);
  assert.equal((await call("GET", "/api/reports/compare?days=7", B)).body.total.sent.invite, 1);
  assert.equal((await call("GET", "/api/insights?days=7")).body.sent.invite, 0);
  assert.equal((await call("GET", "/api/insights?days=7", B)).body.sent.invite, 1);
  assert.equal((await call("GET", "/api/inbox/status", 999)).status, 403, "unbekanntes Konto");
});

test("Rechte: Mitarbeiter und Leser nie Inbox, Kalender, Mail oder Berichte; Verwalter alle Konten", () => {
  const a = team.allowed;
  for (const role of ["member", "viewer"] as const) {
    for (const p of ["/api/inbox/conversations", "/api/inbox/status", "/api/calendar", "/api/reports/week", "/api/email", "/api/m/notify", "/api/settings"]) {
      assert.ok(!a(role, "GET", p), `${role} ${p}`);
    }
    assert.ok(!a(role, "POST", "/api/inbox/sync") && !a(role, "POST", "/api/calendar"));
  }
  assert.ok(a("admin", "GET", "/api/inbox/conversations") && a("admin", "POST", "/api/inbox/sync") && a("admin", "GET", "/api/calendar") && a("admin", "GET", "/api/reports/week"));
  assert.ok(a("owner", "GET", "/api/inbox/conversations"));
  // Verwalter sehen alle Konten, Mitarbeiter nur ihre zugewiesenen
  assert.deepEqual(team.visibleAccounts({ role: "admin", id: 5, name: "V" }).map((x) => x.id), [A, B]);
  // Pfad-Tricks (Groß-/Kleinschreibung, Kodierung) umgehen die Sperre nicht
  assert.ok(!a("member", "GET", team.canonPath("/API/Inbox/conversations")) && !a("member", "GET", team.canonPath("/api/%69nbox/conversations")));
});

test("Gesamtzahl der Ungelesenen = Summe der Reiter, überall dieselbe Zahl", async () => {
  const sum = async (acc?: number) => ((await call("GET", "/api/inbox/tabs", acc)).body as { unread: number | null }[]).reduce((n, t) => n + (t.unread ?? 0), 0);
  assert.equal(await sum(B), 0);
  assert.equal((await call("GET", "/api/inbox/status", B)).body.unread, 0);
  assert.equal(await withAccount(B, () => totalUnread()), 0);
  conv("li:t1", B, "Tina");
  conv("li:t2", B, "Tom");
  assert.equal(await sum(B), 2);
  assert.equal((await call("GET", "/api/inbox/status", B)).body.unread, 2);
  assert.equal((await call("GET", "/api/m/notify?after=0", B)).body.unread, 2);
  assert.equal(await withAccount(B, () => totalUnread()), 2);
  assert.equal((await call("GET", "/api/inbox/status")).body.unread, await sum());
});

test("Handy-Abfrage mit wait=1 antwortet sofort, wenn eine Nachricht eintrifft", async () => {
  const latest = (await call("GET", "/api/m/notify?after=0")).body.latest;
  const t0 = Date.now();
  const p = call("GET", `/api/m/notify?after=${latest}&wait=1`);
  setTimeout(() => emitNewInbound({ channel: "linkedin", conversationId: 1, name: "x", preview: "y", account: null }), 100);
  const r = await p;
  assert.equal(r.status, 200);
  assert.ok(Date.now() - t0 < 5000);
});
