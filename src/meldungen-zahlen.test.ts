// Meldungen folgen den Einstellungen (Kanal, Postfach, Newsletter), die Ungelesen-Zahlen bleiben davon unberührt.
process.env.DATA_DIR = ".test-data/meldungen-zahlen-" + process.pid;
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import express from "express";

const { db, setSetting } = await import("./db.ts");
const store = await import("./inbox/store.ts");
const { inboxRouter } = await import("./inbox/routes.ts");
const { mobileRouter } = await import("./mobile/routes.ts");
const { saveNotifySettings } = await import("./notify.ts");
const { onNewInbound } = await import("./events.ts");
assert.match(process.env.DATA_DIR!, /\.test-data/);

const app = express();
app.use(express.json());
app.use("/api/inbox", inboxRouter);
app.use("/api/m", mobileRouter);
const server = app.listen(0);
after(() => { server.close(); rmSync(process.env.DATA_DIR!, { recursive: true, force: true }); });
const get = async (p: string) => (await fetch(`http://localhost:${(server.address() as { port: number }).port}${p}`)).json() as Promise<any>;

const box = (user: string) => ({ user, pass: "x", provider: "ionos", dailyLimit: 10, smtpHost: "s.test", imapHost: "i.test" });
beforeEach(() => {
  for (const t of ["inbox_messages", "inbox_conversations", "contacts"]) db.exec(`DELETE FROM ${t}`);
  setSetting("mailAccounts", [box("eins@example.com"), box("zwei@example.com")]);
  saveNotifySettings({ windows: true, email: true, linkedin: true, mutedAccounts: [] });
});
const conv = (channel: "email" | "linkedin", key: string, opts: { account?: string; bulk?: boolean } = {}) => {
  const c = store.createConversation({ channel, threadKey: key, contactId: null, account: opts.account ?? null, name: key, bulk: opts.bulk });
  store.addMessage(c.id, { externalId: `m:${key}`, direction: "in", senderName: key, body: `Hallo ${key}`, at: new Date() });
  return c;
};

test("Handy-Meldung: stummes Postfach, abgeschalteter Kanal und Newsletter melden nichts", async () => {
  const start = (await get("/api/m/notify?after=0")).latest;
  saveNotifySettings({ mutedAccounts: ["Eins@Example.com"], linkedin: false });
  conv("email", "m:stumm", { account: "eins@example.com" });
  conv("linkedin", "li:aus");
  conv("email", "m:news", { account: "zwei@example.com", bulk: true });
  const r = await get(`/api/m/notify?after=${start}`);
  assert.equal(r.total, 0);
  conv("email", "m:laut", { account: "zwei@example.com" });
  const r2 = await get(`/api/m/notify?after=${start}`);
  assert.equal(r2.total, 1);
});

test("Ungelesen-Zahlen zählen auch Nachrichten, die keine Meldung auslösen: Reiter = Gesamtzahl = Handy", async () => {
  saveNotifySettings({ mutedAccounts: ["eins@example.com"], linkedin: false });
  conv("email", "m:1", { account: "eins@example.com" });
  conv("linkedin", "li:1");
  conv("email", "m:2", { account: "zwei@example.com" });
  const tabs = await get("/api/inbox/tabs");
  const sum = tabs.reduce((n: number, t: any) => n + (t.unread ?? 0), 0);
  assert.equal(sum, 3);
  assert.equal((await get("/api/inbox/status")).unread, sum);
  assert.equal((await get("/api/m/notify?after=0")).unread, sum);
});

test("Ereignis trägt bulk nur für Newsletter ohne Kontakt", () => {
  const seen: { bulk?: boolean }[] = [];
  const stop = onNewInbound((e) => seen.push(e));
  conv("email", "m:b", { account: "zwei@example.com", bulk: true });
  conv("email", "m:n", { account: "zwei@example.com" });
  stop();
  assert.deepEqual(seen.map((e) => !!e.bulk), [true, false]);
});
