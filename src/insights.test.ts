import { test } from "node:test";
import assert from "node:assert/strict";
import { db } from "./db.ts";
import { insights, queue, contactHistory } from "./insights/routes.ts";

test("Auswertung zählt Aktionen, Annahme- und Antwortquote", () => {
  const k = Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES ('Insights', ?)").run(
    JSON.stringify([{ type: "visit" }, { type: "wait", days: 1 }, { type: "invite" }, { type: "email", subject: "s", text: "t" }])).lastInsertRowid);
  const c = (n: string) => Number(db.prepare("INSERT INTO contacts (first_name, last_name, linkedin_url) VALUES (?, 'X', ?)").run(n, `https://www.linkedin.com/in/${n}-${k}`).lastInsertRowid);
  const a = c("A"), b = c("B");
  const act = (type: string, contact: number, ok = 1, detail = "") =>
    db.prepare("INSERT INTO actions (type, contact_id, campaign_id, ok, detail) VALUES (?, ?, ?, ?, ?)").run(type, contact, k, ok, detail);
  act("invite", a); act("invite", b); act("invite", b, 0);
  act("visit", a, 1, "Einladung angenommen");
  act("message", a); act("message", b);
  act("reply_detected", a);

  const r = insights(30, k);
  assert.equal(r.daily.length, 30);
  assert.equal(r.sent.invite, 2, "fehlgeschlagene Aktionen zählen nicht");
  assert.equal(r.daily.at(-1)!.invite, 2, "heute im Verlauf");
  assert.equal(r.invited, 2);
  assert.equal(r.accepted, 1);
  assert.equal(r.acceptRate, 0.5);
  assert.equal(r.replyRate, 0.5);

  // Warteschlange: Warte-Schritt zeigt die Aktion danach, gestoppte Kampagnen fehlen
  db.prepare("INSERT INTO enrollments (campaign_id, contact_id, step_index, next_run_at) VALUES (?, ?, 1, datetime('now', '+1 day'))").run(k, a);
  db.prepare("INSERT INTO enrollments (campaign_id, contact_id, step_index) VALUES (?, ?, 3)").run(k, b);
  let q = queue(10);
  const mine = q.items.filter((i) => i.campaign_id === k);
  assert.deepEqual(mine.map((i) => i.type), ["email", "invite"], "nach Zeitpunkt sortiert");
  assert.equal(mine.find((i) => i.type === "invite")!.channel, "linkedin");
  db.prepare("UPDATE campaigns SET active = 0 WHERE id = ?").run(k);
  q = queue(10);
  assert.equal(q.items.filter((i) => i.campaign_id === k).length, 0);
});

test("Verlauf eines Kontakts: nur seine Aktionen, mit Kampagnenname, neueste zuerst", () => {
  const k = Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES ('Verlauf', '[]')").run().lastInsertRowid);
  const mk = (n: string) => Number(db.prepare("INSERT INTO contacts (first_name, linkedin_url) VALUES (?, ?)").run(n, `https://www.linkedin.com/in/h-${n}-${k}`).lastInsertRowid);
  const a = mk("a"), b = mk("b");
  db.prepare("INSERT INTO actions (type, contact_id, campaign_id, ok, at) VALUES ('visit', ?, ?, 1, datetime('now', '-1 hour'))").run(a, k);
  db.prepare("INSERT INTO actions (type, contact_id, campaign_id, ok) VALUES ('invite', ?, ?, 0)").run(a, k);
  db.prepare("INSERT INTO actions (type, contact_id, campaign_id, ok) VALUES ('visit', ?, ?, 1)").run(b, k);
  const h = contactHistory(a) as { type: string; ok: number; campaign_name: string }[];
  assert.deepEqual(h.map((x) => x.type), ["invite", "visit"]);
  assert.equal(h[0].ok, 0);
  assert.equal(h[0].campaign_name, "Verlauf");
});
