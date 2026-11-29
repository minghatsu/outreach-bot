// Kampagnen Ende-zu-Ende im Trockenlauf: LinkedIn und SMTP sind Attrappen, es geht nichts nach außen.
process.env.DATA_DIR = ".test-data/campaign-" + process.pid;
process.env.MAIL_USER = "sascha@example.de";
process.env.MAIL_PASSWORD = "x";
process.env.MAIL_FROM_NAME = "Sascha";
process.env.SENDER_COMPANY = "Muster GmbH";
process.env.SENDER_ADDRESS = "Musterstraße 1, 12345 Musterstadt";

import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

const { db, setSetting } = await import("./db.ts");
const li = await import("./linkedin.ts");
const mail = await import("./email.ts");
const engine = await import("./engine.ts");
const { DEFAULT_LIMITS, canDo } = await import("./limits.ts");
assert.match(process.env.DATA_DIR!, /\.test-data/);
after(() => rmSync(process.env.DATA_DIR!, { recursive: true, force: true }));

const calls: string[] = [];
const sentMails: { to: string; subject: string; text: string }[] = [];
let connected = true;
let replied = false;
let danger: string | null = null;

li.__setLinkedInDriver({
  async visitProfile(u) { calls.push("visit " + u); return danger ? { kind: "pause", detail: danger } : { kind: "done" }; },
  async sendInvite(u, n) { calls.push(`invite ${u} | ${n ?? ""}`); return { kind: "done" }; },
  async isConnected(u) { calls.push("check " + u); return { kind: "done", connected }; },
  async sendMessage(u, t) { calls.push(`message ${u} | ${t}`); return { kind: "done" }; },
  async hasReplied() { return replied; },
});
mail.__setTransportFactory(() => ({
  async sendMail(m: any) { sentMails.push({ to: m.to, subject: m.subject, text: m.text }); return {}; },
  async verify() { return true; },
  close() {},
} as any));

const allDay = { workingHours: { start: 0, end: 24, days: [0, 1, 2, 3, 4, 5, 6] } };

beforeEach(() => {
  for (const t of ["actions", "enrollments", "campaigns", "contacts", "unsubscribes"]) db.exec(`DELETE FROM ${t}`);
  calls.length = 0; sentMails.length = 0; connected = true; replied = false; danger = null;
  engine.resume();
  setSetting("limits", allDay);
});

function contact(first: string, url: string | null, email: string | null) {
  return Number(db.prepare("INSERT INTO contacts (first_name,last_name,company,position,linkedin_url,email) VALUES (?,?,?,?,?,?)")
    .run(first, "Muster", "ACME", "CEO", url, email).lastInsertRowid);
}
function campaign(steps: unknown[]) {
  return Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES (?,?)").run("Test", JSON.stringify(steps)).lastInsertRowid);
}
function enroll(cid: number, ids: number[]) {
  for (const id of ids) db.prepare("INSERT INTO enrollments (campaign_id, contact_id, next_run_at) VALUES (?,?,datetime('now','-1 minutes'))").run(cid, id);
}
const state = (id: number) => db.prepare("SELECT * FROM enrollments WHERE contact_id=?").get(id) as any;
// Wartezeit-Schritte zählen nicht als Aktion (tick gibt false zurück), deshalb feste Anzahl Durchläufe
async function drain(max = 15) { let n = 0; for (let i = 0; i < max; i++) if (await engine.tick()) n++; return n; }
function fastForward() { db.prepare("UPDATE enrollments SET next_run_at=datetime('now','-1 minutes') WHERE state='active'").run(); }

const full = [
  { type: "visit" },
  { type: "invite", note: "Hallo {{Vorname}}" },
  { type: "wait_accept", maxDays: 14 },
  { type: "message", text: "Danke {{Vorname}} von {{Firma}}" },
  { type: "wait", days: 3 },
  { type: "email", subject: "Kurze Frage {{Vorname}}", text: "Hallo {{Vorname}}" },
];

test("Volle Sequenz Besuch → Einladung → Annahme → Nachricht → Warten → E-Mail", async () => {
  const c = contact("Anna", "https://www.linkedin.com/in/anna/", "anna@firma.de");
  enroll(campaign(full), [c]);
  await drain();
  fastForward(); // 3 Tage Wartezeit überspringen
  db.prepare("UPDATE enrollments SET next_run_at=datetime('now','-1 minutes')").run();
  await drain();
  assert.deepEqual(calls.map((x) => x.split(" ")[0]), ["visit", "invite", "check", "message"]);
  assert.match(calls[1], /Hallo Anna/);
  assert.match(calls[3], /Danke Anna von ACME/);
  assert.equal(sentMails.length, 1);
  assert.equal(sentMails[0].to, "anna@firma.de");
  assert.match(sentMails[0].subject, /Kurze Frage Anna/);
  assert.equal(state(c).state, "done");
  const logged = db.prepare("SELECT type FROM actions WHERE ok=1 ORDER BY id").all().map((r: any) => r.type);
  assert.deepEqual(logged, ["visit", "invite", "visit", "message", "email"]);
});

test("Noch nicht angenommen: Sequenz wartet, ohne weiterzugehen", async () => {
  connected = false;
  const c = contact("Bea", "https://www.linkedin.com/in/bea/", null);
  enroll(campaign(full), [c]);
  await drain();
  assert.equal(state(c).state, "active");
  assert.equal(state(c).step_index, 2);
  assert.ok(!calls.some((x) => x.startsWith("message")));
});

test("Nicht angenommen nach Frist: springt zur E-Mail, sonst überspringt", async () => {
  connected = false;
  const a = contact("Cora", "https://www.linkedin.com/in/cora/", "cora@firma.de");
  const b = contact("Dan", "https://www.linkedin.com/in/dan/", null);
  enroll(campaign(full), [a, b]);
  await drain();
  db.prepare("UPDATE enrollments SET step_started_at=datetime('now','-20 days'), next_run_at=datetime('now','-1 minutes') WHERE state='active'").run();
  await drain();
  assert.equal(sentMails.length, 1);
  assert.equal(sentMails[0].to, "cora@firma.de");
  assert.equal(state(a).state, "done");
  assert.equal(state(b).state, "skipped");
});

test("Ohne LinkedIn-Adresse geht es direkt per E-Mail weiter", async () => {
  const c = contact("Eva", null, "eva@firma.de");
  enroll(campaign(full), [c]);
  await drain();
  assert.equal(calls.length, 0);
  assert.equal(sentMails.length, 1);
  assert.equal(state(c).state, "done");
});

test("Tageslimit für Einladungen wird eingehalten", async () => {
  setSetting("limits", { ...allDay, daily: { ...DEFAULT_LIMITS.daily, invite: 3 }, weekly: { ...DEFAULT_LIMITS.weekly, invite: 3 } });
  const ids = [1, 2, 3, 4].map((i) => contact("P" + i, `https://www.linkedin.com/in/p${i}/`, null));
  enroll(campaign([{ type: "invite" }]), ids);
  await drain();
  const invites = calls.filter((x) => x.startsWith("invite")).length;
  assert.ok(invites >= 1 && invites <= 3, "Einladungen: " + invites);
  assert.equal(canDo("invite"), false);
  assert.ok(invites < 4);
});

test("Außerhalb der Arbeitszeit passiert nichts", async () => {
  setSetting("limits", { workingHours: { start: 0, end: 0, days: [] } });
  const c = contact("Fia", "https://www.linkedin.com/in/fia/", null);
  enroll(campaign([{ type: "visit" }]), [c]);
  assert.equal(await drain(), 0);
  assert.equal(calls.length, 0);
});

test("Antwort stoppt die Sequenz vor der E-Mail", async () => {
  const c = contact("Gus", "https://www.linkedin.com/in/gus/", "gus@firma.de");
  enroll(campaign(full), [c]);
  await drain();
  replied = true;
  fastForward();
  await drain();
  assert.equal(state(c).state, "replied");
  assert.equal(sentMails.length, 0);
});

test("Sicherheitswarnung pausiert den Planer", async () => {
  danger = "Captcha";
  const c = contact("Hal", "https://www.linkedin.com/in/hal/", null);
  enroll(campaign([{ type: "visit" }]), [c]);
  await engine.tick();
  assert.equal(engine.isPaused().paused, true);
  assert.equal(await engine.tick(), false);
});

test("Gesperrte E-Mail-Adressen werden nicht angeschrieben", async () => {
  db.prepare("INSERT INTO unsubscribes (email) VALUES (?)").run("ivo@firma.de");
  const c = contact("Ivo", null, "ivo@firma.de");
  enroll(campaign([{ type: "email", subject: "x", text: "y" }]), [c]);
  await drain();
  assert.equal(sentMails.length, 0);
  assert.equal(state(c).state, "skipped");
});

test("Ein Limit von 1 pro Tag ergibt nie eine Quote von 0", async () => {
  const { dailyQuota } = await import("./limits.ts");
  for (let d = 1; d <= 28; d++)
    assert.equal(dailyQuota({ ...DEFAULT_LIMITS, daily: { ...DEFAULT_LIMITS.daily, invite: 1 } }, "invite", new Date(2026, 10, d)), 1);
});
