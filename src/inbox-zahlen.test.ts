// Ungelesen-Zahlen: Reiter, Gesamtzahl (Status, Benachrichtigung) und blaue Punkte kommen aus derselben Quelle.
process.env.DATA_DIR = ".test-data/inbox-zahlen-" + process.pid;
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import express from "express";

const { db, setSetting } = await import("./db.ts");
const store = await import("./inbox/store.ts");
const { inboxRouter, totalUnread } = await import("./inbox/routes.ts");
const { mobileRouter } = await import("./mobile/routes.ts");
assert.match(process.env.DATA_DIR!, /\.test-data/);
after(() => rmSync(process.env.DATA_DIR!, { recursive: true, force: true }));

const box = (user: string) => ({ user, pass: "x", provider: "ionos", dailyLimit: 10, smtpHost: "s.test", imapHost: "i.test" });
beforeEach(() => {
  for (const t of ["inbox_messages", "inbox_conversations", "contacts"]) db.exec(`DELETE FROM ${t}`);
  setSetting("mailAccounts", [box("eins@example.com"), box("zwei@example.com")]);
});

const conv = (channel: "linkedin" | "email", key: string, opts: { account?: string; bulk?: boolean } = {}) => {
  const c = store.createConversation({ channel, threadKey: key, contactId: null, account: opts.account ?? null, name: key, bulk: opts.bulk });
  store.addMessage(c.id, { externalId: `m:${key}`, direction: "in", senderName: key, body: `Hallo ${key}`, at: new Date() });
  return c;
};

const app = express();
app.use(express.json());
app.use("/api/inbox", inboxRouter);
app.use("/api/m", mobileRouter);
const server = app.listen(0);
after(() => server.close());
const get = async (p: string) => (await fetch(`http://localhost:${(server.address() as { port: number }).port}${p}`)).json() as Promise<any>;

test("Gesamtzahl = Summe der Reiter = Zahl der Unterhaltungen mit blauem Punkt", async () => {
  conv("linkedin", "li:1");
  conv("email", "m:1", { account: "eins@example.com" });
  conv("email", "m:2", { account: "eins@example.com" });
  conv("email", "m:3", { account: "zwei@example.com" });
  const archived = conv("email", "m:4", { account: "zwei@example.com" });
  db.prepare("UPDATE inbox_conversations SET archived = 1 WHERE id = ?").run(archived.id);
  conv("email", "m:5", { account: "zwei@example.com", bulk: true }); // Newsletter ohne Kontakt zählt nicht

  const tabs = await get("/api/inbox/tabs");
  assert.deepEqual(tabs.map((t: any) => t.unread), [1, 2, 1]);
  const dots = (await get("/api/inbox/conversations?limit=80")).filter((c: any) => c.unread).length;
  const sum = tabs.reduce((n: number, t: any) => n + t.unread, 0);
  assert.equal(sum, 4);
  assert.equal(dots, sum, "blaue Punkte");
  assert.equal(await totalUnread(), sum);
  const st = await get("/api/inbox/status");
  assert.equal(st.unread, sum, "Inbox-Reiter");
  assert.equal(st.unreadLinkedin + st.mailboxes.reduce((n: number, m: any) => n + m.unread, 0), st.unread, "Summe der Reiterzahlen aus dem Status");
  assert.deepEqual(st.mailboxes.map((m: any) => m.unread), [2, 1]);
  assert.equal((await get("/api/m/notify?after=0")).unread, sum, "Benachrichtigung und Programmsymbol");
});

test("Gelesen/ungelesen ändert alle Zahlen gemeinsam", async () => {
  const a = conv("email", "m:a", { account: "eins@example.com" });
  conv("email", "m:b", { account: "zwei@example.com" });
  assert.equal(await totalUnread(), 2);
  store.markRead(a.id);
  assert.equal(await totalUnread(), 1);
  assert.equal((await get("/api/inbox/status")).unread, 1);
  assert.deepEqual((await get("/api/inbox/tabs")).map((t: any) => t.unread), [0, 0, 1]);
});

test("Ungelesenes in einem nicht mehr eingerichteten Postfach: Summe bleibt gleich der Reiter-Summe", async () => {
  conv("email", "m:x", { account: "alt@example.com" });
  const tabs = await get("/api/inbox/tabs");
  assert.equal(await totalUnread(), tabs.reduce((n: number, t: any) => n + t.unread, 0));
});

test("Abgleich mit dem Posteingang: gelesene Mails senken die Zahl, ungelesene bleiben", () => {
  const a = store.createConversation({ channel: "email", threadKey: "m:a", contactId: null, account: "eins@example.com", name: "a" });
  const b = store.createConversation({ channel: "email", threadKey: "m:b", contactId: null, account: "eins@example.com", name: "b" });
  store.addMessage(a.id, { externalId: "mail:<a@x>", messageId: "<a@x>", direction: "in", senderName: "a", body: "Hallo", at: new Date() });
  store.addMessage(b.id, { externalId: "mail:<b@x>", messageId: "<b@x>", direction: "in", senderName: "b", body: "Hallo", at: new Date() });
  assert.equal(store.unreadCount("email", "eins@example.com"), 2);
  store.reconcileEmailUnread("eins@example.com", new Set(["<b@x>"]));
  assert.equal(store.unreadCount("email", "eins@example.com"), 1);
});

test("Abgleich: gemischte Unterhaltung, fehlende Message-ID und Kanäle/Postfächer", () => {
  const mk = (key: string, account: string, ids: (string | undefined)[], channel: "email" | "linkedin" = "email") => {
    const c = store.createConversation({ channel, threadKey: key, contactId: null, account, name: key });
    ids.forEach((id, i) => store.addMessage(c.id, { externalId: `${key}:${i}`, messageId: id, direction: "in", senderName: key, body: `Hallo ${i}`, at: new Date(Date.now() + i * 1000) }));
    return c;
  };
  mk("gemischt", "eins@example.com", ["<g1@x>", "<g2@x>"]); // eine Mail noch ungelesen: bleibt ungelesen
  mk("ohneid", "eins@example.com", [undefined]); // nicht entscheidbar: bleibt
  mk("gelesen", "eins@example.com", ["<r@x>"]); // im Posteingang nicht ungelesen: wird gelesen
  mk("anderes", "zwei@example.com", ["<z@x>"]); // anderes Postfach: unberührt
  mk("li:x", "", [undefined], "linkedin"); // LinkedIn: unberührt
  store.reconcileEmailUnread("eins@example.com", new Set(["<g2@x>"]));
  assert.equal(store.unreadCount("email", "eins@example.com"), 2);
  assert.equal(store.unreadCount("email", "zwei@example.com"), 1);
  assert.equal(store.unreadCount("linkedin"), 1);
  store.reconcileEmailUnread("eins@example.com", new Set());
  assert.equal(store.unreadCount("email", "eins@example.com"), 1, "nur die ohne Message-ID bleibt");
});
