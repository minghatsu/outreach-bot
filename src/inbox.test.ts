import { test } from "node:test";
import assert from "node:assert/strict";
import { db } from "./db.ts";
import * as store from "./inbox/store.ts";
import { importEmail, stripQuoted, replyByEmail, __setReplyTransport } from "./inbox/email-sync.ts";
import { parseLiTime, importThread } from "./inbox/linkedin-sync.ts";
import { recordCampaignLinkedIn } from "./inbox/hooks.ts";
import type { Contact } from "./types.ts";

process.env.MAIL_USER = "sascha@firma.de";
process.env.MAIL_PASSWORD = "x";

const OWN = ["sascha@firma.de"];
function mime(h: Record<string, string>, body: string): Buffer {
  const head = Object.entries({ "MIME-Version": "1.0", "Content-Type": "text/plain; charset=utf-8", ...h })
    .map(([k, v]) => `${k}: ${v}`).join("\r\n");
  return Buffer.from(`${head}\r\n\r\n${body}`);
}

function addContact(first: string, last: string, email: string | null, li: string | null): Contact {
  const r = db.prepare("INSERT INTO contacts (first_name, last_name, email, linkedin_url) VALUES (?, ?, ?, ?)").run(first, last, email, li);
  return { id: Number(r.lastInsertRowid), first_name: first, last_name: last, company: "", position: "", email, linkedin_url: li };
}

test("zitierte Originalmail wird abgeschnitten", () => {
  assert.equal(stripQuoted("Gerne!\n\nAm 28.11.2026 um 10:00 schrieb Sascha:\n> Hallo"), "Gerne!");
  assert.equal(stripQuoted("Ok\nOn Mon, Nov 30, 2026 at 9:00 AM Sascha\nwrote:\n> x"), "Ok");
  assert.equal(stripQuoted("> nur Zitat"), "> nur Zitat");
});

test("E-Mail-Verlauf: Mail, Antwort und eigene Antwort landen in einer Unterhaltung", async () => {
  const c = addContact("Anna", "Muster", "anna@kunde.de", null);
  const first = mime({ From: "Sascha <sascha@firma.de>", To: "Anna <anna@kunde.de>", Subject: "Kurze Frage", "Message-ID": "<m1@firma.de>", Date: "Fri, 20 Nov 2026 09:00:00 +0100" }, "Hallo Anna, ...");
  const reply = mime({ From: "Anna Muster <anna@kunde.de>", To: "sascha@firma.de", Subject: "AW: Kurze Frage", "Message-ID": "<r1@kunde.de>", "In-Reply-To": "<m1@firma.de>", References: "<m1@firma.de>", Date: "Fri, 20 Nov 2026 10:00:00 +0100" }, "Gerne, rufen Sie an.\n\nAm 30.11.2026 schrieb Sascha:\n> Hallo Anna");
  assert.equal(await importEmail(first, { account: OWN[0], ownAddresses: OWN, fallbackKey: "1" }), "out");
  assert.equal(await importEmail(reply, { account: OWN[0], ownAddresses: OWN, fallbackKey: "2" }), "in");
  assert.equal(await importEmail(reply, { account: OWN[0], ownAddresses: OWN, fallbackKey: "2" }), null, "kein Duplikat");
  const list = store.listConversations({ contactId: c.id });
  assert.equal(list.length, 1);
  const conv = store.getConversation((list[0] as { id: number }).id)!;
  assert.equal(conv.subject, "Kurze Frage");
  assert.equal(conv.unread, 1);
  const msgs = store.messagesOf(conv.id);
  assert.deepEqual(msgs.map((m) => m.direction), ["out", "in"]);
  assert.equal(msgs[1].body, "Gerne, rufen Sie an.");

  // Antwort aus der Inbox: im selben Verlauf, ohne Kampagnen-Footer
  const sent: Record<string, unknown>[] = [];
  __setReplyTransport(() => ({ sendMail: async (m: Record<string, unknown>) => { sent.push(m); return {} as never; } }));
  await replyByEmail(conv, "Danke, ich melde mich.");
  assert.equal(sent[0].to, "anna@kunde.de");
  assert.equal(sent[0].inReplyTo, "<r1@kunde.de>");
  assert.equal(sent[0].subject, "Re: Kurze Frage");
  assert.deepEqual(sent[0].references, ["<m1@firma.de>", "<r1@kunde.de>"]);
  assert.equal(store.getConversation(conv.id)!.unread, 0);
  assert.equal(store.messagesOf(conv.id).length, 3);
});

test("Newsletter werden markiert und standardmäßig ausgeblendet", async () => {
  const nl = mime({ From: "news@shop.de", To: "sascha@firma.de", Subject: "Angebote", "Message-ID": "<n1@shop.de>", "List-Unsubscribe": "<mailto:x@shop.de>" }, "Rabatt!");
  await importEmail(nl, { account: OWN[0], ownAddresses: OWN, fallbackKey: "3" });
  const hidden = store.listConversations({ q: "angebote" });
  const shown = store.listConversations({ q: "angebote", bulk: true });
  assert.equal(hidden.length, 0);
  assert.equal(shown.length, 1);
});

test("LinkedIn-Zeitangaben", () => {
  const now = new Date(2026, 10, 30, 15, 0); // Montag, 30.11.2026
  const f = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  assert.equal(f(parseLiTime("Heute", "10:32", now)), "2026-11-30 10:32");
  assert.equal(f(parseLiTime("Gestern", "9:05", now)), "2026-11-29 9:05");
  assert.equal(f(parseLiTime("Freitag", "8:00 PM", now)), "2026-11-27 20:00");
  assert.equal(f(parseLiTime("12. Nov.", "11:00", now)), "2026-11-12 11:00");
  assert.equal(f(parseLiTime("Dez 24", "", now)), "2025-12-24 12:00");
  assert.equal(f(parseLiTime("03.02.2025", "07:15", now)), "2025-2-3 7:15");
});

test("LinkedIn-Unterhaltung: Import, keine Duplikate, Antwort stoppt Sequenz", () => {
  const c = addContact("Ben", "Beispiel", null, "https://www.linkedin.com/in/ben-b/");
  const k = db.prepare("INSERT INTO campaigns (name, steps_json) VALUES ('T', '[]')").run();
  const campaignId = Number(k.lastInsertRowid);
  db.prepare("INSERT INTO enrollments (campaign_id, contact_id) VALUES (?, ?)").run(campaignId, c.id);
  db.prepare("INSERT INTO actions (type, contact_id, campaign_id, ok, at) VALUES ('message', ?, ?, 1, datetime('now', '-1 hour'))").run(c.id, campaignId);

  // vom Planer gesendet, bevor die Unterhaltung abgerufen wurde
  recordCampaignLinkedIn(c, "Danke fürs Vernetzen, Ben!");
  const now = new Date();
  const summary = { threadId: "2-abc", url: "https://www.linkedin.com/messaging/thread/2-abc/", name: "Ben Beispiel", preview: "Gern!", timeLabel: "10:00" };
  const thread = {
    name: "Ben Beispiel",
    profileUrl: "https://www.linkedin.com/in/Ben-B/",
    avatarUrl: "https://media.licdn.com/dms/image/ben.jpg",
    seen: true,
    messages: [
      { sender: "Sascha Mustermann", dayLabel: "Heute", timeLabel: "", text: "Danke fürs Vernetzen, Ben!" },
      { sender: "Ben Beispiel", dayLabel: "Heute", timeLabel: "", text: "Gern! Worum geht's?" },
    ],
  };
  assert.equal(importThread(summary, thread, "Sascha Mustermann", now), 1);
  assert.equal(importThread(summary, thread, "Sascha Mustermann", now), 0, "zweiter Abruf ohne neue Nachrichten");
  const conv = store.conversationByKey("li:2-abc")!;
  assert.equal(conv.contact_id, c.id);
  assert.equal(conv.avatar_url, "https://media.licdn.com/dms/image/ben.jpg");
  assert.equal(conv.out_seen, 1);
  assert.equal(store.conversationByKey(`li:contact:${c.id}`), undefined, "vorläufige Unterhaltung übernommen");
  const msgs = store.messagesOf(conv.id);
  assert.deepEqual(msgs.map((m) => m.direction), ["out", "in"], "eigene Nachricht nicht doppelt");
  const e = db.prepare("SELECT state FROM enrollments WHERE contact_id = ?").get(c.id) as { state: string };
  assert.equal(e.state, "replied");
  // neue eigene Nachricht (Senden): „Gesehen“ gilt nicht mehr
  store.addMessage(conv.id, { externalId: "li:test-neu", direction: "out", senderName: "Sascha Mustermann", body: "Noch eine Frage", at: new Date(Date.now() + 60_000) });
  assert.equal(store.getConversation(conv.id)!.out_seen, 0);
});

test("alte LinkedIn-Nachrichten stoppen keine Sequenz und zählen nicht als ungelesen", () => {
  const c = addContact("Clara", "Alt", null, "https://www.linkedin.com/in/clara-alt/");
  const k = db.prepare("INSERT INTO campaigns (name, steps_json) VALUES ('T2', '[]')").run();
  const campaignId = Number(k.lastInsertRowid);
  db.prepare("INSERT INTO enrollments (campaign_id, contact_id) VALUES (?, ?)").run(campaignId, c.id);
  db.prepare("INSERT INTO actions (type, contact_id, campaign_id, ok, at) VALUES ('invite', ?, ?, 1, datetime('now', '-1 hour'))").run(c.id, campaignId);
  const summary = { threadId: "2-old", url: "https://www.linkedin.com/messaging/thread/2-old/", name: "Clara Alt", preview: "Ok", timeLabel: "03.02.2025" };
  const thread = {
    name: "Clara Alt",
    profileUrl: "https://www.linkedin.com/in/clara-alt/",
    messages: [
      { sender: "Clara Alt", dayLabel: "03.02.2025", timeLabel: "10:00", text: "Ok" },
      { sender: "Clara Alt", dayLabel: "04.02.2025", timeLabel: "10:00", text: "Ok" },
    ],
  };
  assert.equal(importThread(summary, thread, "Sascha Mustermann"), 2, "gleicher Text an zwei Tagen bleibt zweimal");
  const conv = store.conversationByKey("li:2-old")!;
  assert.equal(conv.unread, 0);
  const e = db.prepare("SELECT state FROM enrollments WHERE contact_id = ?").get(c.id) as { state: string };
  assert.equal(e.state, "active");
});

test("LinkedIn-Inbox: liest unabhängig von Uhrzeit und Tagen, auch bei Pause von Hand, nicht nach einer Warnung", async () => {
  const { linkedInBlocker, MANUAL_PAUSE } = await import("./inbox/sync.ts");
  const { pause, resume } = await import("./engine.ts");
  const sunday = (h: number) => new Date(2026, 10, 29, h, 30);
  resume();
  assert.equal(linkedInBlocker(sunday(14)), null, "Sonntag Nachmittag geht");
  assert.equal(linkedInBlocker(sunday(3)), null, "nachts geht auch");
  pause(MANUAL_PAUSE);
  assert.equal(linkedInBlocker(sunday(14)), null, "von Hand pausiert: Lesen geht weiter");
  pause("LinkedIn verlangt eine Prüfung");
  assert.match(linkedInBlocker(sunday(14)) ?? "", /Prüfung/);
  resume();
});

test("cleanName entfernt den angehängten LinkedIn-Status", () => {
  assert.equal(store.cleanName("Dominik Schmid Status: offline"), "Dominik Schmid");
  assert.equal(store.cleanName("Simon Rüger Status: online"), "Simon Rüger");
  assert.equal(store.cleanName("Ben Beispiel"), "Ben Beispiel");
});

test("Filter: geantwortet und ohne Antwort", () => {
  const mk = (key: string, dirs: ("in" | "out")[]) => {
    const c = store.createConversation({ channel: "linkedin", threadKey: key, contactId: null, name: key, address: null, threadUrl: null });
    dirs.forEach((d, i) => store.addMessage(c.id, { externalId: `${key}-${i}`, direction: d, senderName: "x", body: `t${i}`, at: new Date(Date.now() - 60_000 * (10 - i)) }));
    return c.id;
  };
  const a = mk("li:filter-a", ["out"]);
  const b = mk("li:filter-b", ["out", "in"]);
  const ids = (r: "none" | "yes") => store.listConversations({ channel: "linkedin", replied: r, limit: 200 }).map((c) => Number(c.id));
  assert.ok(ids("none").includes(a) && !ids("none").includes(b));
  assert.ok(ids("yes").includes(b) && !ids("yes").includes(a));
});

import { buildReplyPrompt } from "./ai/prompt.ts";
test("buildReplyPrompt nimmt nur die letzten 12 Nachrichten", () => {
  const h = Array.from({ length: 20 }, (_, i) => ({ who: (i % 2 ? "me" : "them") as "me" | "them", text: `msg${i}` }));
  const p = buildReplyPrompt("Anna", h);
  assert.ok(p.includes("msg19") && !p.includes("msg0\n") && !p.includes("msg7\n"));
});

test("Kontaktkarte liefert Zusatzfelder und Kampagnen", () => {
  const c = addContact("Karla", "Karte", "karla@karte.de", null);
  db.prepare("UPDATE contacts SET phone = '123', region = 'Bayern', custom_json = ? WHERE id = ?").run(JSON.stringify([{ name: "Quelle", value: "Messe" }]), c.id);
  const d = store.contactDetail(c.id) as unknown as { phone: string; region: string; custom_json: string; campaigns: unknown[] };
  assert.equal(d.phone, "123");
  assert.equal(d.region, "Bayern");
  assert.equal(JSON.parse(d.custom_json)[0].value, "Messe");
  assert.deepEqual(d.campaigns, []);
  assert.equal(store.contactDetail(null), null);
});

test("Filter: Tags, Archiv, letzte Nachricht", () => {
  const c = addContact("Tina", "Tag", "tina@tag.de", null);
  db.prepare("UPDATE contacts SET tags = 'Heiß, Messe' WHERE id = ?").run(c.id);
  const r = db.prepare("INSERT INTO inbox_conversations (channel, thread_key, contact_id, counterpart_name, last_direction) VALUES ('linkedin', 'tk-filter', ?, 'Tina Tag', 'out')").run(c.id);
  const id = Number(r.lastInsertRowid);
  const ids = (f: store.ListFilter) => (store.listConversations({ channel: "linkedin", ...f }) as { id: number }[]).map((x) => x.id);
  assert.ok(ids({ tagsIn: ["Messe"] }).includes(id));
  assert.ok(!ids({ tagsIn: ["Heiß"], tagsOut: ["Messe"] }).includes(id));
  assert.ok(ids({ last: "out" }).includes(id));
  assert.ok(!ids({ last: "in" }).includes(id));
  store.setArchived(id, true);
  assert.ok(!ids({}).includes(id));
  assert.ok(ids({ archived: true }).includes(id));
  store.setArchived(id, false);
  store.setReminder(id, 1);
  assert.ok(ids({ reminder: true }).includes(id));
  db.prepare("UPDATE inbox_conversations SET reminder_at = datetime('now', '-1 hours') WHERE id = ?").run(id);
  assert.equal((store.listConversations({ channel: "linkedin" }) as { id: number; unread: number }[]).find((x) => x.id === id)?.unread, 1);
});

test("Gesprächspartner werden automatisch Kontakt (nicht 'LinkedIn Mitglied')", () => {
  const url = "https://www.linkedin.com/in/auto-person";
  const id = store.ensureContact(url, "Anna Beispiel Müller");
  assert.ok(id);
  const row = db.prepare("SELECT first_name, last_name FROM contacts WHERE id = ?").get(id) as { first_name: string; last_name: string };
  assert.deepEqual({ ...row }, { first_name: "Anna", last_name: "Beispiel Müller" });
  assert.equal(store.ensureContact(url, "Anna Beispiel Müller"), id); // kein Duplikat
  assert.equal(store.ensureContact("https://www.linkedin.com/in/x", "LinkedIn Mitglied"), null);
  assert.equal(store.ensureContact(null, "Ohne Profil"), null);
  const r = db.prepare("INSERT INTO inbox_conversations (channel, thread_key, counterpart_name, counterpart_address) VALUES ('linkedin', 'tk-bf', 'Bernd Neu', 'https://www.linkedin.com/in/bernd-neu')").run();
  assert.ok(store.backfillContacts() >= 1);
  assert.ok((db.prepare("SELECT contact_id FROM inbox_conversations WHERE id = ?").get(r.lastInsertRowid) as { contact_id: number | null }).contact_id);
});

test("Ein Profilbild bei zwei Unterhaltungen wird gesperrt", () => {
  const mk = (k: string) => Number(db.prepare("INSERT INTO inbox_conversations (channel, thread_key, counterpart_name) VALUES ('linkedin', ?, ?)").run(k, k).lastInsertRowid);
  const a = mk("av-a"), b = mk("av-b"), c = mk("av-c");
  const get = (id: number) => (db.prepare("SELECT avatar_url FROM inbox_conversations WHERE id = ?").get(id) as { avatar_url: string | null }).avatar_url;
  store.updateConversation(a, { avatar_url: "https://media.licdn.com/x1" });
  assert.equal(get(a), "https://media.licdn.com/x1");
  store.updateConversation(b, { avatar_url: "https://media.licdn.com/x1" });
  assert.equal(get(a), null);
  assert.equal(get(b), null);
  store.updateConversation(a, { avatar_url: "https://media.licdn.com/x1" }); // bleibt gesperrt
  assert.equal(get(a), null);
  store.updateConversation(c, { avatar_url: "https://media.licdn.com/own-c" });
  assert.equal(get(c), "https://media.licdn.com/own-c");
});

test("Beim Start werden schon gespeicherte Doppel-Bilder entfernt", () => {
  const mk = (k: string, u: string) => Number(db.prepare("INSERT INTO inbox_conversations (channel, thread_key, counterpart_name, avatar_url) VALUES ('linkedin', ?, ?, ?)").run(k, k, u).lastInsertRowid);
  const a = mk("pv-a", "https://media.licdn.com/dup"), b = mk("pv-b", "https://media.licdn.com/dup"), c = mk("pv-c", "https://media.licdn.com/solo");
  assert.ok(store.purgeSharedAvatars() >= 1);
  const get = (id: number) => (db.prepare("SELECT avatar_url FROM inbox_conversations WHERE id = ?").get(id) as { avatar_url: string | null }).avatar_url;
  assert.equal(get(a), null); assert.equal(get(b), null);
  assert.equal(get(c), "https://media.licdn.com/solo");
});

test("E-Mail endgültig löschen: nur E-Mail, unbekanntes Postfach lässt alles unverändert", async () => {
  const { trashEmailConversation } = await import("./inbox/email-sync.ts");
  const li = db.prepare("INSERT INTO inbox_conversations (channel, thread_key, counterpart_name, subject, last_at) VALUES ('linkedin', 'li:trash-test', 'X', '', datetime('now'))").run();
  await assert.rejects(trashEmailConversation(store.getConversation(Number(li.lastInsertRowid))!), /nur bei E-Mail/);
  const em = db.prepare("INSERT INTO inbox_conversations (channel, thread_key, account, counterpart_name, subject, last_at) VALUES ('email', 'email:trash-test', 'weg@nirgends.de', 'Y', '', datetime('now'))").run();
  await assert.rejects(trashEmailConversation(store.getConversation(Number(em.lastInsertRowid))!), /gibt es nicht mehr/);
  assert.ok(store.getConversation(Number(em.lastInsertRowid)));
});
