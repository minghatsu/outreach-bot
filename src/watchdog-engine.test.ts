// Der Wächter hält im Planer nur die betroffene Aktion an: Trockenlauf mit Attrappe, es geht nichts nach außen.
process.env.DATA_DIR = ".test-data/watchdog-" + process.pid;

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

const { db, setSetting } = await import("./db.ts");
const li = await import("./linkedin.ts");
const engine = await import("./engine.ts");
const { saveResults } = await import("./watchdog.ts");
assert.match(process.env.DATA_DIR!, /\.test-data/);
after(() => rmSync(process.env.DATA_DIR!, { recursive: true, force: true }));

const calls: string[] = [];
li.__setLinkedInDriver({
  async visitProfile(u) { calls.push("visit " + u); return { kind: "done" }; },
  async sendInvite(u) { calls.push("invite " + u); return { kind: "done" }; },
  async isConnected() { return { kind: "done", connected: false }; },
  async sendMessage(u) { calls.push("message " + u); return { kind: "done" }; },
  async hasReplied() { return false; },
});

test("angehaltene Nachrichten werden nicht gesendet, Besuche laufen weiter, nach Reparatur geht es los", async () => {
  setSetting("limits", { workingHours: { start: 0, end: 24, days: [0, 1, 2, 3, 4, 5, 6] } });
  const cid = Number(db.prepare("INSERT INTO campaigns (name, steps_json, active) VALUES (?,?,1)").run("T", JSON.stringify([{ type: "message", text: "Hi" }])).lastInsertRowid);
  const vid = Number(db.prepare("INSERT INTO campaigns (name, steps_json, active) VALUES (?,?,1)").run("V", JSON.stringify([{ type: "visit" }])).lastInsertRowid);
  const mk = (n: string) => Number(db.prepare("INSERT INTO contacts (first_name,last_name,linkedin_url) VALUES (?,?,?)").run(n, "X", `https://www.linkedin.com/in/${n}/`).lastInsertRowid);
  const a = mk("anna"), b = mk("bert");
  for (const [camp, c] of [[cid, a], [vid, b]]) db.prepare("INSERT INTO enrollments (campaign_id, contact_id, next_run_at) VALUES (?,?,datetime('now','-1 minutes'))").run(camp, c);

  saveResults([{ id: "message-box", label: "Nachrichtenfeld", status: "broken" }]);
  while (await engine.tick()) { /* alles Fällige abarbeiten */ }
  assert.deepEqual(calls, ["visit https://www.linkedin.com/in/bert/"], "nur der Besuch lief");
  const row = db.prepare("SELECT state FROM enrollments WHERE contact_id=?").get(a) as { state: string };
  assert.equal(row.state, "active", "die Nachricht wartet, sie ist nicht fehlgeschlagen");

  saveResults([{ id: "message-box", label: "Nachrichtenfeld", status: "ok" }]);
  while (await engine.tick()) { /* */ }
  assert.ok(calls.includes("message https://www.linkedin.com/in/anna/"));
});
