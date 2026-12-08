// Handy-Inbox: Liste und Zahlen kommen vom Server, nicht aus den letzten 80 Unterhaltungen.
process.env.DATA_DIR = ".test-data/inbox-handy-liste-" + process.pid;
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import express from "express";

const { db } = await import("./db.ts");
const store = await import("./inbox/store.ts");
const { inboxRouter } = await import("./inbox/routes.ts");
assert.match(process.env.DATA_DIR!, /\.test-data/);
after(() => rmSync(process.env.DATA_DIR!, { recursive: true, force: true }));

const app = express();
app.use(express.json());
app.use("/api/inbox", inboxRouter);
const server = app.listen(0);
after(() => server.close());
const get = async (p: string) => (await fetch(`http://localhost:${(server.address() as { port: number }).port}${p}`)).json() as Promise<any>;

test("Antworten und Gesendet sind auch dann vollständig, wenn viele neuere Unterhaltungen davor liegen", async () => {
  for (const t of ["inbox_messages", "inbox_conversations", "contacts"]) db.exec(`DELETE FROM ${t}`);
  const day = (n: number) => new Date(Date.now() - n * 86400_000);
  // 3 alte LinkedIn-Unterhaltungen mit Antwort, danach 100 neuere ohne Antwort
  for (let i = 0; i < 3; i++) {
    const c = store.createConversation({ channel: "linkedin", threadKey: `li:alt${i}`, contactId: null, name: `Alt ${i}` });
    store.addMessage(c.id, { externalId: `a${i}`, direction: "in", senderName: `Alt ${i}`, body: "Hallo", at: day(200 + i) });
  }
  for (let i = 0; i < 100; i++) {
    const c = store.createConversation({ channel: "linkedin", threadKey: `li:neu${i}`, contactId: null, name: `Neu ${i}` });
    store.addMessage(c.id, { externalId: `n${i}`, direction: "out", senderName: "Ich", body: "Hi", at: day(i % 150) });
  }
  const mail = store.createConversation({ channel: "email", threadKey: "m:1", contactId: null, account: "eins@example.com", name: "Mail" });
  store.addMessage(mail.id, { externalId: "m1", direction: "in", senderName: "Mail", body: "Hallo", at: day(1) });

  const replied = await get("/api/inbox/conversations?limit=40&channel=linkedin&replied=yes");
  assert.equal(replied.length, 3);
  const sent = await get("/api/inbox/conversations?limit=40&channel=linkedin&replied=none");
  assert.equal(sent.length, 40);
  const more = await get(`/api/inbox/conversations?limit=200&channel=linkedin&replied=none&before=${encodeURIComponent(sent[sent.length - 1].last_at)}`);
  assert.equal(more.length, 60);
  assert.equal((await get("/api/inbox/conversations?channel=email&account=EINS@example.com")).length, 1);
  assert.equal((await get("/api/inbox/conversations?channel=email&account=zwei@example.com")).length, 0);
  assert.deepEqual((await get("/api/inbox/status")).linkedinCounts, { all: 103, sent: 100, replied: 3 });
});

test("Nachladen verliert bei gleicher Uhrzeit nichts", async () => {
  for (const t of ["inbox_messages", "inbox_conversations", "contacts"]) db.exec(`DELETE FROM ${t}`);
  const same = new Date(Date.now() - 86400_000);
  for (let i = 0; i < 60; i++) {
    const c = store.createConversation({ channel: "linkedin", threadKey: `li:g${i}`, contactId: null, name: `Gleich ${i}` });
    store.addMessage(c.id, { externalId: `g${i}`, direction: "out", senderName: "Ich", body: "Hi", at: same });
  }
  const seen = new Set<number>();
  let before = "";
  for (let page = 0; page < 5; page++) {
    const list = await get(`/api/inbox/conversations?limit=40&channel=linkedin${before}`);
    list.forEach((c: { id: number }) => seen.add(c.id));
    if (list.length < 40) break;
    const last = list[list.length - 1];
    before = `&before=${encodeURIComponent(last.last_at)}&beforeId=${last.id}`;
  }
  assert.equal(seen.size, 60);
});
