import { test } from "node:test";
import assert from "node:assert/strict";
import { db } from "./db.ts";
import * as store from "./inbox/store.ts";
import * as sched from "./inbox/scheduled.ts";
import { __setReplyTransport } from "./inbox/email-sync.ts";
import { __setLinkedInReply } from "./inbox/send.ts";
import { pause, resume } from "./engine.ts";

process.env.MAIL_USER = "sascha@firma.de";
process.env.MAIL_PASSWORD = "x";

// Mittwoch, 2. Dezember 2026, 10:00 Ortszeit: Arbeitszeit
const WORK = new Date(2026, 11, 2, 10, 0, 0);
const NIGHT = new Date(2026, 11, 2, 23, 0, 0);
const at = (d: Date, min = 0) => new Date(d.getTime() + min * 60_000).toISOString();

const sentMail: Record<string, unknown>[] = [];
const sentLi: string[] = [];
__setReplyTransport(() => ({ sendMail: async (m: Record<string, unknown>) => { sentMail.push(m); return {} as never; } }));
__setLinkedInReply(async (_url, text) => { sentLi.push(text); return { kind: "done" }; });

let n = 0;
function conv(channel: "email" | "linkedin") {
  n++;
  return store.createConversation({
    channel, threadKey: `t${n}`, contactId: null, name: `Person ${n}`,
    address: channel === "email" ? `p${n}@kunde.de` : `https://www.linkedin.com/in/p${n}`,
    threadUrl: channel === "linkedin" ? `https://www.linkedin.com/messaging/thread/2-${n}/` : null,
    subject: channel === "email" ? "Hallo" : "", account: channel === "email" ? "sascha@firma.de" : null,
  });
}
const status = (id: number) => (db.prepare("SELECT status, reason FROM inbox_scheduled WHERE id = ?").get(id) as { status: string; reason: string | null });

test("Mail wird zur gewählten Zeit gesendet, vorher nicht", async () => {
  const c = conv("email");
  const s = sched.schedule(c, "  Bis morgen!  ", at(WORK, 30), WORK);
  assert.equal(s.body, "Bis morgen!");
  assert.equal(await sched.runDue(WORK), 0);
  assert.equal(status(s.id).status, "pending");
  assert.equal(await sched.runDue(new Date(WORK.getTime() + 31 * 60_000)), 1);
  assert.equal(status(s.id).status, "sent");
  assert.equal(sentMail.at(-1)?.to, `p${n}@kunde.de`);
  assert.equal(store.messagesOf(c.id).at(-1)?.body, "Bis morgen!");
  assert.equal(await sched.runDue(new Date(WORK.getTime() + 60 * 60_000)), 0, "kein zweiter Versand");
});

test("Ändern und Abbrechen gehen bis zum Versand", async () => {
  const c = conv("email");
  const s = sched.schedule(c, "alt", at(WORK, 60), WORK);
  sched.update(s.id, { text: "neu", at: at(WORK, 120) }, WORK);
  assert.equal(sched.list(c.id)[0].body, "neu");
  assert.equal(await sched.runDue(new Date(WORK.getTime() + 61 * 60_000)), 0, "neue Zeit gilt");
  sched.cancel(s.id);
  assert.equal(await sched.runDue(new Date(WORK.getTime() + 200 * 60_000)), 0);
  assert.equal(sched.list(c.id).length, 0);
  assert.throws(() => sched.update(s.id, { text: "x" }, WORK), /erledigt/);
  assert.throws(() => sched.cancel(s.id), /schon weg|gesendet/);
});

test("Eingaben werden geprüft", () => {
  const c = conv("email");
  assert.throws(() => sched.schedule(c, "", at(WORK, 5), WORK), /Text/);
  assert.throws(() => sched.schedule(c, "x".repeat(8001), at(WORK, 5), WORK), /lang/);
  assert.throws(() => sched.schedule(c, "x", "kein Datum", WORK), /Uhrzeit/);
  assert.throws(() => sched.schedule(c, "x", at(WORK, -120), WORK), /schon vorbei/);
  assert.throws(() => sched.schedule(c, "x", at(WORK, 60 * 24 * 400), WORK), /Jahr/);
  const li = conv("linkedin"); db.prepare("UPDATE inbox_conversations SET thread_url = NULL WHERE id = ?").run(li.id);
  assert.throws(() => sched.schedule(store.getConversation(li.id)!, "x", at(WORK, 5), WORK), /noch nicht geladen/);
});

test("LinkedIn wartet außerhalb der Arbeitszeit mit sichtbarem Grund und geht danach raus", async () => {
  __setPacingOff();
  const c = conv("linkedin");
  const s = sched.schedule(c, "Danke dir!", at(WORK, -1), WORK);
  assert.equal(await sched.runDue(NIGHT), 0);
  assert.match(status(s.id).reason ?? "", /Arbeitszeit/);
  assert.equal(sched.list(c.id)[0].status, "pending");
  assert.deepEqual(sentLi, []);
  assert.equal(await sched.runDue(new Date(2026, 11, 3, 9, 30)), 1);
  assert.deepEqual(sentLi, ["Danke dir!"]);
  assert.equal(status(s.id).status, "sent");
});

test("angehaltener Planer hält geplante LinkedIn-Nachrichten an", async () => {
  __setPacingOff();
  const c = conv("linkedin");
  const s = sched.schedule(c, "Hallo", at(WORK, -1), WORK);
  pause("Test-Stopp");
  try {
    assert.equal(await sched.runDue(WORK), 0);
    assert.match(status(s.id).reason ?? "", /angehalten.*Test-Stopp/);
  } finally { resume(); }
  assert.equal(await sched.runDue(WORK), 1);
});

test("zwei LinkedIn-Nachrichten gehen nie direkt hintereinander raus", async () => {
  __setPacingOff();
  const a = conv("linkedin"), b = conv("linkedin");
  const s1 = sched.schedule(a, "eins", at(WORK, -1), WORK), s2 = sched.schedule(b, "zwei", at(WORK, -1), WORK);
  assert.equal(await sched.runDue(WORK), 1);
  assert.equal(status(s1.id).status, "sent");
  assert.equal(status(s2.id).status, "pending");
  assert.match(status(s2.id).reason ?? "", /Pause/);
});

test("Fehler bei LinkedIn wird wiederholt, danach sichtbar als gescheitert", async () => {
  __setPacingOff();
  const c = conv("linkedin");
  __setLinkedInReply(async () => ({ kind: "fail", detail: "Eingabefeld nicht gefunden" }));
  try {
    const s = sched.schedule(c, "Hi", at(WORK, -1), WORK);
    let t = WORK;
    for (let i = 0; i < 3; i++) { assert.equal(await sched.runDue(t), 0); t = new Date(t.getTime() + 11 * 60_000); }
    assert.equal(status(s.id).status, "failed");
    assert.match(status(s.id).reason ?? "", /Eingabefeld/);
    // neu planen setzt zurück
    __setLinkedInReply(async (_u, text) => { sentLi.push(text); return { kind: "done" }; });
    sched.update(s.id, { at: at(t, 0) }, t);
    assert.equal(await sched.runDue(t), 1);
  } finally { __setLinkedInReply(async (_u, text) => { sentLi.push(text); return { kind: "done" }; }); }
});

test("Mail-Fehler ohne sichere Nichtzustellung wird nicht wiederholt (kein Doppelversand)", async () => {
  const c = conv("email");
  __setReplyTransport(() => ({ sendMail: async () => { throw Object.assign(new Error("Antwort des Servers unklar"), { code: "ESOCKET" }); } }));
  const s = sched.schedule(c, "Hi", at(WORK, -1), WORK);
  assert.equal(await sched.runDue(WORK), 0);
  assert.equal(status(s.id).status, "failed");
  __setReplyTransport(() => ({ sendMail: async () => { throw Object.assign(new Error("Server nicht erreichbar"), { code: "ECONNREFUSED" }); } }));
  const s2 = sched.schedule(c, "Hi 2", at(WORK, -1), WORK);
  await sched.runDue(WORK);
  assert.equal(status(s2.id).status, "pending", "Verbindung kam nie zustande: später erneut");
  __setReplyTransport(() => ({ sendMail: async (m: Record<string, unknown>) => { sentMail.push(m); return {} as never; } }));
  assert.equal(await sched.runDue(new Date(WORK.getTime() + 11 * 60_000)), 1);
});

test("nach einem Neustart: Wartendes bleibt erhalten, Halbgesendetes wird angehalten statt doppelt gesendet", async () => {
  const c = conv("email");
  const pending = sched.schedule(c, "bleibt", at(WORK, -1), WORK);
  const half = sched.schedule(c, "unklar", at(WORK, -1), WORK);
  db.prepare("UPDATE inbox_scheduled SET status = 'sending' WHERE id = ?").run(half.id);
  assert.equal(sched.recover(), 1);
  assert.equal(status(half.id).status, "failed");
  assert.match(status(half.id).reason ?? "", /unterbrochen/);
  assert.equal(await sched.runDue(WORK), 1);
  assert.equal(status(pending.id).status, "sent");
  assert.equal(status(half.id).status, "failed");
});

test("Unterhaltung gelöscht: geplante Nachricht verschwindet mit", () => {
  const c = conv("email");
  const s = sched.schedule(c, "x", at(WORK, 5), WORK);
  store.deleteConversation(c.id);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM inbox_scheduled WHERE id = ?").get(s.id) && (db.prepare("SELECT COUNT(*) AS n FROM inbox_scheduled WHERE id = ?").get(s.id) as { n: number }).n, 0);
});

test("höchstens 50 geplante Nachrichten gleichzeitig", () => {
  const c = conv("email");
  db.prepare("DELETE FROM inbox_scheduled").run();
  for (let i = 0; i < sched.MAX_PENDING; i++) sched.schedule(c, `m${i}`, at(WORK, 5), WORK);
  assert.throws(() => sched.schedule(c, "zu viel", at(WORK, 5), WORK), /schon 50 Nachrichten/);
  db.prepare("DELETE FROM inbox_scheduled").run();
});

function __setPacingOff() { sched.__resetPacing(); }

test("überfällige wartende Nachricht: Text lässt sich ändern, Zeit bleibt; Gescheitertes braucht neue Zeit", async () => {
  __setPacingOff();
  const c = conv("linkedin");
  const s = sched.schedule(c, "Tippfehler", at(WORK, -1), WORK);
  assert.equal(await sched.runDue(NIGHT), 0);
  sched.update(s.id, { text: "Korrigiert" }, NIGHT);
  assert.equal(sched.list(c.id)[0].body, "Korrigiert");
  assert.equal(await sched.runDue(new Date(2026, 11, 3, 9, 30)), 1);
  assert.equal(sentLi.at(-1), "Korrigiert");
  const m = conv("email");
  const f = sched.schedule(m, "x", at(WORK, -1), WORK);
  db.prepare("UPDATE inbox_scheduled SET status = 'failed', done_at = datetime('now') WHERE id = ?").run(f.id);
  assert.throws(() => sched.update(f.id, { text: "y" }, WORK), /neue Zeit/);
  sched.update(f.id, { at: at(WORK, 60) }, WORK);
  assert.equal((db.prepare("SELECT done_at FROM inbox_scheduled WHERE id = ?").get(f.id) as { done_at: string | null }).done_at, null);
});

test("Zeitüberschreitung beim Mailversand wird nicht wiederholt (Mail könnte schon angenommen sein)", async () => {
  const c = conv("email");
  __setReplyTransport(() => ({ sendMail: async () => { throw Object.assign(new Error("Timeout"), { code: "ETIMEDOUT" }); } }));
  const s = sched.schedule(c, "Hi", at(WORK, -1), WORK);
  await sched.runDue(WORK);
  assert.equal(status(s.id).status, "failed");
  __setReplyTransport(() => ({ sendMail: async (m: Record<string, unknown>) => { sentMail.push(m); return {} as never; } }));
});

test("LinkedIn: Fehler nach dem Senden wird nicht wiederholt", async () => {
  __setPacingOff();
  const c = conv("linkedin");
  __setLinkedInReply(async () => { throw new Error("Browser abgestürzt"); });
  try {
    const s = sched.schedule(c, "Hi", at(WORK, -1), WORK);
    await sched.runDue(WORK);
    assert.equal(status(s.id).status, "failed");
  } finally { __setLinkedInReply(async (_u, text) => { sentLi.push(text); return { kind: "done" }; }); }
});

test("Sperrliste gilt beim Senden: Plan vor der Sperre geht nicht mehr raus", async () => {
  const c = conv("email");
  const s = sched.schedule(c, "Hi", at(WORK, 30), WORK);
  const before = sentMail.length;
  const { addRule } = await import("./blocklist/store.ts");
  addRule("domain", "kunde.de");
  assert.equal(await sched.runDue(new Date(WORK.getTime() + 31 * 60_000)), 0);
  assert.equal(sentMail.length, before);
  assert.equal(status(s.id).status, "failed");
  assert.match(status(s.id).reason ?? "", /Sperrliste/);
  db.prepare("DELETE FROM blocklist").run();
});
