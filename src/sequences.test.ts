// Bedingungen, neue Aktionen und A/B-Tests (LinkedIn ist eine Attrappe)
process.env.DATA_DIR = ".test-data/sequences-" + process.pid;
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

const { db, setSetting } = await import("./db.ts");
const li = await import("./linkedin.ts");
const engine = await import("./engine.ts");
const { validateSteps, abStats, targetIndex } = await import("./sequences.ts");
const { dailyQuota, getLimits } = await import("./limits.ts");
assert.match(process.env.DATA_DIR!, /\.test-data/);
after(() => rmSync(process.env.DATA_DIR!, { recursive: true, force: true }));

const calls: string[] = [];
let connected = false;
li.__setLinkedInDriver({
  async visitProfile() { calls.push("visit"); return { kind: "done" }; },
  async sendInvite(_u: string, n?: string) { calls.push(`invite | ${n ?? ""}`); return { kind: "done" }; },
  async isConnected() { return { kind: "done", connected }; },
  async sendMessage(u: string, t: string) { calls.push(`message ${u} | ${t}`); return { kind: "done" }; },
  async hasReplied() { return false; },
  async followProfile() { calls.push("follow"); return { kind: "done" }; },
  async likeLatestPost() { calls.push("like"); return { kind: "done" }; },
  async endorseSkill() { calls.push("endorse"); return { kind: "done" }; },
} as any);

const allDay = { workingHours: { start: 0, end: 24, days: [0, 1, 2, 3, 4, 5, 6] } };
beforeEach(() => {
  for (const t of ["actions", "enrollments", "campaigns", "contacts"]) db.exec(`DELETE FROM ${t}`);
  calls.length = 0; connected = false; engine.resume(); setSetting("limits", allDay);
});

const contact = (n: string, extra: Record<string, string> = {}) =>
  Number(db.prepare("INSERT INTO contacts (first_name,last_name,linkedin_url,email,connection) VALUES (?,?,?,?,?)")
    .run(n, "X", `https://www.linkedin.com/in/${n}/`, extra.email ?? null, extra.connection ?? "").lastInsertRowid);
const campaign = (steps: unknown[]) => Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES ('T',?)").run(JSON.stringify(steps)).lastInsertRowid);
const enroll = (cid: number, id: number) =>
  Number(db.prepare("INSERT INTO enrollments (campaign_id, contact_id, next_run_at) VALUES (?,?,datetime('now','-1 minutes'))").run(cid, id).lastInsertRowid);
const state = (id: number) => db.prepare("SELECT * FROM enrollments WHERE id=?").get(id) as any;
async function drain(n = 12) { for (let i = 0; i < n; i++) { db.exec("UPDATE enrollments SET next_run_at = datetime('now','-1 minutes') WHERE state='active'"); await engine.tick(); } }

test("Prüfung beim Speichern: nur Sprünge nach vorn", () => {
  assert.throws(() => validateSteps([{ type: "if", cond: "accepted", then: 0, else: "end" }, { type: "visit" }]), /späteren Schritt/);
  assert.throws(() => validateSteps([{ type: "if", cond: "komisch", then: "next", else: "end" }]), /Bedingung/);
  assert.throws(() => validateSteps([{ type: "like2" }]), /gibt es nicht/);
  assert.equal(validateSteps([{ type: "if", cond: "accepted", then: "next", else: 2 }, { type: "visit" }]).length, 2);
  assert.equal(targetIndex(0, 3, 5), 4, "ungültiger Sprung geht zum nächsten Schritt");
  assert.equal(targetIndex("end", 1, 5), 5);
});

test("Bedingung: angenommen → Nachricht, sonst E-Mail", async () => {
  const steps = [
    { type: "visit" },
    { type: "if", cond: "accepted", then: "next", else: 4 },
    { type: "message", text: "Hallo LinkedIn" },
    { type: "end" },
    { type: "email", subject: "Betreff", text: "Mail" },
  ];
  const cid = campaign(steps);
  const yes = contact("ja", { connection: "connected", email: "ja@example.de" });
  const no = contact("nein", { connection: "pending", email: "nein@example.de" });
  const eYes = enroll(cid, yes), eNo = enroll(cid, no);
  await drain();
  assert.deepEqual(calls.filter((c) => c.startsWith("message")), ["message https://www.linkedin.com/in/ja/ | Hallo LinkedIn"]);
  assert.equal(state(eYes).state, "done");
  assert.ok(state(eNo).step_index >= 4, "Nein-Zweig wurde zur E-Mail gesprungen");
});

test("Bedingung steht hinter 'Warten bis angenommen': Frist abgelaufen → Bedingung entscheidet statt Abbruch", async () => {
  const cid = campaign([
    { type: "wait_accept", maxDays: 1 },
    { type: "if", cond: "accepted", then: "next", else: "end" },
    { type: "message", text: "Danke" },
  ]);
  const c = contact("spät", { connection: "pending" });
  const e = enroll(cid, c);
  db.prepare("UPDATE enrollments SET step_started_at = datetime('now','-3 days') WHERE id=?").run(e);
  await drain();
  assert.equal(state(e).state, "done");
  assert.equal(calls.length, 0, "keine Nachricht an nicht Angenommene");
});

test("Folgen, Liken, Bestätigen: eigenes Limit, nur einmal je Kontakt", async () => {
  const cid = campaign([{ type: "follow" }, { type: "like" }, { type: "endorse" }]);
  const c = contact("x"); const e = enroll(cid, c);
  await drain();
  assert.deepEqual(calls, ["follow", "like", "endorse"]);
  assert.equal(state(e).state, "done");
  // zweite Kampagne: nichts doppelt
  calls.length = 0;
  const cid2 = campaign([{ type: "follow" }, { type: "like" }]);
  const e2 = enroll(cid2, c);
  await drain();
  assert.deepEqual(calls, []);
  assert.equal(state(e2).state, "done");
  // Limits getrennt gezählt
  const cnt = (t: string) => (db.prepare("SELECT COUNT(*) n FROM actions WHERE type=? AND ok=1").get(t) as any).n;
  assert.deepEqual([cnt("follow"), cnt("like"), cnt("endorse")], [1, 1, 1]);
});

test("Tageslimit für Folgen wird eingehalten", async () => {
  setSetting("limits", { ...allDay, daily: { follow: 1 }, weekly: { follow: 5 } });
  const cid = campaign([{ type: "follow" }]);
  for (let i = 0; i < 3; i++) enroll(cid, contact("f" + i));
  await drain(10);
  assert.equal(calls.filter((c) => c === "follow").length, dailyQuota(getLimits(), "follow"));
  assert.equal(dailyQuota(getLimits(), "follow"), 1);
});

test("A/B: ausgewogen verteilt, richtige Fassung, feste Variante je Kontakt", async () => {
  const cid = campaign([{ type: "message", text: "Fassung A", textB: "Fassung B" }]);
  const ids = [0, 1, 2, 3].map((i) => enroll(cid, contact("ab" + i)));
  await drain();
  const vs = ids.map((i) => state(i).variant).sort();
  assert.deepEqual(vs, ["A", "A", "B", "B"]);
  assert.equal(calls.filter((c) => c.endsWith("Fassung A")).length, 2);
  assert.equal(calls.filter((c) => c.endsWith("Fassung B")).length, 2);
});

test("A/B-Auswertung nennt erst bei genug Daten einen Gewinner", () => {
  const cid = campaign([{ type: "message", text: "A", textB: "B" }]);
  assert.equal(abStats(cid)!.winner, null);
  const add = (v: string, n: number, replied: number) => {
    for (let i = 0; i < n; i++) {
      const c = contact(`${v}${i}${Math.random()}`);
      db.prepare("INSERT INTO enrollments (campaign_id, contact_id, state, variant, step_index) VALUES (?,?,?,?,1)")
        .run(cid, c, i < replied ? "replied" : "done", v);
    }
  };
  add("A", 20, 2); add("B", 19, 8);
  assert.equal(abStats(cid)!.winner, null, "B hat erst 19");
  add("B", 1, 0);
  const r = abStats(cid)!;
  assert.equal(r.metric, "replied");
  assert.equal(r.winner, "B");
  assert.equal(abStats(campaign([{ type: "visit" }])), null);
});

test("A/B bei Einladungen zählt nur, wer wirklich eine Einladung bekam", () => {
  const cid = campaign([{ type: "invite", note: "A", noteB: "B" }]);
  const add = (v: string, n: number, invited: boolean) => {
    for (let i = 0; i < n; i++) {
      const c = contact(`${v}${invited}${i}${Math.random()}`, { connection: "connected" });
      db.prepare("INSERT INTO enrollments (campaign_id, contact_id, state, variant, step_index) VALUES (?,?,'done',?,1)").run(cid, c, v);
      if (invited) db.prepare("INSERT INTO actions (type, ok, contact_id, campaign_id) VALUES ('invite',1,?,?)").run(c, cid);
    }
  };
  add("A", 20, true); add("B", 20, false); // B waren alle schon vernetzt, es ging keine Einladung raus
  const r = abStats(cid)!;
  assert.equal(r.metric, "accepted");
  assert.equal(r.b.reached, 0);
  assert.equal(r.winner, null);
});

test("Bedingungen kosten keine Wartezeit: 'replied' gibt es nicht mehr", () => {
  assert.throws(() => validateSteps([{ type: "if", cond: "replied", then: "next", else: "end" }, { type: "visit" }]), /Bedingung/);
});
