// Emoji-Reaktionen auf LinkedIn-Nachrichten: Speicher, Abruf, Route (Limit, Pausen) und die Seitenlogik gegen eine Attrappe.
process.env.DATA_DIR = ".test-data/reactions-" + process.pid;
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync, existsSync } from "node:fs";
import type { AddressInfo } from "node:net";
import express from "express";
import { chromium } from "playwright";

const { db } = await import("./db.ts");
const store = await import("./inbox/store.ts");
const { importThread } = await import("./inbox/linkedin-sync.ts");
const { inboxRouter } = await import("./inbox/routes.ts");
const li = await import("./linkedin.ts");
assert.match(process.env.DATA_DIR!, /\.test-data/);

const app = express();
app.use(express.json());
app.use("/api/inbox", inboxRouter);
const server = app.listen(0);
const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/inbox`;
after(() => { server.close(); li.__setLinkedInDriver(null); rmSync(process.env.DATA_DIR!, { recursive: true, force: true }); });
beforeEach(() => {
  for (const t of ["actions", "inbox_messages", "inbox_conversations", "contacts"]) db.exec(`DELETE FROM ${t}`);
  li.__setLinkedInDriver(null);
});

const summary = { threadId: "2-abc==", url: "https://www.linkedin.com/messaging/thread/2-abc==/", name: "Anna Muster", preview: "Hallo", timeLabel: "10:00" };
const thread = (reactions?: { emoji: string; mine: boolean }[]): import("./linkedin.ts").LiThread => ({
  name: "Anna Muster", profileUrl: null,
  messages: [
    { sender: "Sascha", dayLabel: "Heute", timeLabel: "09:00", text: "Hallo Anna" },
    { sender: "Anna Muster", dayLabel: "Heute", timeLabel: "09:30", text: "Gerne!", reactions },
  ],
});
const convId = () => (db.prepare("SELECT id FROM inbox_conversations").get() as { id: number }).id;
const post = (path: string, body: unknown) => fetch(base() + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() as any }));
const msgOf = (text: string) => store.messagesOf(convId()).find((m) => m.body === text)!;

test("Reaktionen aus LinkedIn werden übernommen, ersetzt und entfernt", () => {
  importThread(summary, thread([{ emoji: "👍", mine: false }]), "Sascha", new Date("2026-12-01T12:00:00"));
  let m = store.messagesWithReactions(convId()).find((x) => x.body === "Gerne!")!;
  assert.deepEqual(m.reactions, { me: [], them: ["👍"] });
  importThread(summary, thread([{ emoji: "❤️", mine: false }, { emoji: "👏", mine: true }]), "Sascha", new Date("2026-12-01T12:00:00"));
  m = store.messagesWithReactions(convId()).find((x) => x.body === "Gerne!")!;
  assert.deepEqual(m.reactions, { me: ["👏"], them: ["❤️"] });
  importThread(summary, thread([]), "Sascha", new Date("2026-12-01T12:00:00"));
  assert.deepEqual(store.messagesWithReactions(convId()).find((x) => x.body === "Gerne!")!.reactions, { me: [], them: [] });
  // Ohne gelesene Reaktionen (Feld fehlt) bleibt der alte Stand
  store.setReaction(msgOf("Gerne!").id, "them", "😂", true);
  importThread(summary, thread(undefined), "Sascha", new Date("2026-12-01T12:00:00"));
  assert.deepEqual(store.messagesWithReactions(convId()).find((x) => x.body === "Gerne!")!.reactions.them, ["😂"]);
});

const setup = () => {
  importThread(summary, thread(), "Sascha", new Date("2026-12-01T12:00:00"));
  return { cid: convId(), mid: msgOf("Gerne!").id };
};

test("Route: setzt und nimmt zurück, Limit und Fehler werden gemeldet", async () => {
  const calls: unknown[][] = [];
  li.__setLinkedInDriver({
    visitProfile: async () => ({ kind: "done" }), sendInvite: async () => ({ kind: "done" }), isConnected: async () => ({ kind: "done" }),
    sendMessage: async () => ({ kind: "done" }), hasReplied: async () => false,
    reactToMessage: async (...a) => { calls.push(a); return { kind: "done" }; },
  });
  const { cid, mid } = setup();
  let r = await post(`/conversations/${cid}/messages/${mid}/react`, { emoji: "👍" });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.messages.find((m: any) => m.id === mid).reactions, { me: ["👍"], them: [] });
  assert.equal(calls.length, 1);
  assert.equal((calls[0][1] as { text: string }).text, "Gerne!");
  assert.equal(calls[0][3], true);
  r = await post(`/conversations/${cid}/messages/${mid}/react`, { emoji: "👍", on: false });
  assert.deepEqual(r.json.messages.find((m: any) => m.id === mid).reactions, { me: [], them: [] });
  assert.equal(calls[1][3], false);
  // nur die Reaktionen, die LinkedIn anbietet
  r = await post(`/conversations/${cid}/messages/${mid}/react`, { emoji: "🦄" });
  assert.equal(r.status, 400);
  // Nachricht aus einer anderen Unterhaltung
  r = await post(`/conversations/${cid}/messages/999999/react`, { emoji: "👍" });
  assert.equal(r.status, 400);
  // Tageslimit: nur das Setzen zählt
  const used = (db.prepare("SELECT COUNT(*) AS n FROM actions WHERE type = 'react'").get() as { n: number }).n;
  assert.equal(used, 1, "Zurücknehmen zählt nicht mit");
  db.prepare("UPDATE inbox_conversations SET thread_url = NULL").run();
  r = await post(`/conversations/${cid}/messages/${mid}/react`, { emoji: "👍" });
  assert.match(r.json.error, /noch nicht von LinkedIn abgerufen/);
});

test("Route: LinkedIn meldet einen Fehler, dann bleibt die Anzeige unverändert", async () => {
  li.__setLinkedInDriver({
    visitProfile: async () => ({ kind: "done" }), sendInvite: async () => ({ kind: "done" }), isConnected: async () => ({ kind: "done" }),
    sendMessage: async () => ({ kind: "done" }), hasReplied: async () => false,
    reactToMessage: async () => ({ kind: "fail", detail: "Knopf nicht gefunden" }),
  });
  const { cid, mid } = setup();
  const r = await post(`/conversations/${cid}/messages/${mid}/react`, { emoji: "👏" });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /Knopf nicht gefunden/);
  assert.deepEqual(store.messagesWithReactions(cid).find((m) => m.id === mid)!.reactions, { me: [], them: [] });
});

test("E-Mail-Unterhaltungen lassen keine Reaktion zu", async () => {
  const c = store.createConversation({ channel: "email", threadKey: "<x@y>", contactId: null, name: "Bob" });
  store.addMessage(c.id, { externalId: "e1", direction: "in", senderName: "Bob", body: "Hi", at: new Date() });
  const r = await post(`/conversations/${c.id}/messages/${msgOfAll(c.id)}/react`, { emoji: "👍" });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /nur bei LinkedIn/);
});
const msgOfAll = (cid: number) => store.messagesOf(cid)[0].id;

// ---- Seitenlogik gegen eine nachgebaute LinkedIn-Unterhaltung (keine echte Seite!) ----
const MOCK = `<meta charset="utf-8"><div class="msg-s-message-list"><ul>
  <li class="msg-s-message-list__event"><time class="msg-s-message-list__time-heading">Heute</time>
    <span class="msg-s-message-group__name">Anna Muster</span><time class="msg-s-message-group__timestamp">09:30</time>
    <div class="msg-s-event-listitem__body">Gerne!</div>
    <button class="msg-reactions-reaction-trigger" aria-label="Mit Emoji reagieren" style="display:none">+</button>
    <div class="msg-reaction-list"><button class="msg-reaction-pill">👍 1</button><button class="msg-reaction-pill active" aria-pressed="true">👏</button></div></li>
  <li class="msg-s-message-list__event"><span class="msg-s-message-group__name">Sascha</span>
    <div class="msg-s-event-listitem__body">Gerne!</div>
    <button class="msg-reactions-reaction-trigger" aria-label="Mit Emoji reagieren" style="display:none">+</button>
    <div class="msg-reaction-list" id="mine"></div></li>
</ul></div>
<div class="picker" role="menu" hidden><button>👍</button><button>❤️</button></div>
<script>
  document.querySelectorAll('li').forEach((l) => { l.onmouseenter = () => { l.querySelector('.msg-reactions-reaction-trigger').style.display = 'inline'; }; });
  document.querySelectorAll('.msg-reactions-reaction-trigger').forEach((b) => b.onclick = () => { window.__li = b.closest('li'); document.querySelector('.picker').hidden = false; });
  document.querySelectorAll('.picker button').forEach((b) => b.onclick = () => {
    const c = document.createElement('button'); c.className = 'msg-reaction-pill active'; c.setAttribute('aria-pressed', 'true'); c.textContent = b.textContent;
    window.__li.querySelector('.msg-reaction-list').append(c); document.querySelector('.picker').hidden = true;
  });
  document.addEventListener('click', (e) => { const p = e.target.closest('.msg-reaction-pill.active'); if (p && p.closest('#mine')) p.remove(); });
</script>`;

async function withPage(t: import("node:test").TestContext, fn: (p: import("playwright").Page) => Promise<void>) {
  const exe = ["/opt/pw-browsers/chromium"].find((x) => existsSync(x));
  let br;
  try { br = await chromium.launch(exe ? { executablePath: exe } : {}); } catch { t.skip("Kein Browser installiert (z. B. in der Prüfung auf GitHub)"); return; }
  try {
    const p = await br.newPage();
    await p.addInitScript("window.__name = (f) => f");
    await p.setContent(MOCK);
    await p.evaluate("window.__name = (f) => f"); // tsx fügt diese Hilfsfunktion ein, das gebaute Programm nicht
    await fn(p);
  } finally { await br.close(); }
}

test("Seite: Reaktionen werden gelesen (eigene und fremde)", async (t) => {
  await withPage(t, async (p) => {
    const th = await li.readThreadDom(p);
    const first = th.messages[0].reactions!;
    assert.deepEqual(first.map((r) => [r.emoji, r.mine]).sort(), [["👍", false], ["👏", true]]);
    assert.deepEqual(th.messages[1].reactions, []);
  });
});

test("Seite: Reaktion setzen und wieder zurücknehmen; gleiche Texte werden von unten gezählt", async (t) => {
  await withPage(t, async (p) => {
    // zwei Nachrichten mit „Gerne!“: fromEnd 0 = die untere (Sascha)
    assert.deepEqual(await li.reactOnPage(p, { text: "Gerne!", fromEnd: 0 }, "❤️", true), { kind: "done" });
    assert.equal(await p.locator("#mine .msg-reaction-pill").innerText(), "❤️");
    assert.deepEqual(await li.reactOnPage(p, { text: "Gerne!", fromEnd: 0 }, "❤️", false), { kind: "done" });
    assert.equal(await p.locator("#mine .msg-reaction-pill").count(), 0);
    const missing = await li.reactOnPage(p, { text: "Gibt es nicht", fromEnd: 0 }, "👍", true);
    assert.equal(missing.kind, "fail");
  });
});
