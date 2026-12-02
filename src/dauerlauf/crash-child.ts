// Hilfsprogramm für dauerlauf.test.ts: simuliert einen Absturz mitten im Senden und den Neustart danach.
import { appendFileSync } from "node:fs";
import path from "node:path";

const mode = process.argv[2];
const dir = process.env.DATA_DIR!;
const sentLog = path.join(dir, "gesendet.log");
const { db, setSetting } = await import("../db.ts");
const li = await import("../linkedin.ts");
const engine = await import("../engine.ts");
const { withAccount } = await import("../scope.ts");

li.__setLinkedInDriver({
  async visitProfile() { return { kind: "done" }; },
  async sendInvite() { return { kind: "done" }; },
  async isConnected() { return { kind: "done", connected: true }; },
  async sendMessage(u, t) {
    appendFileSync(sentLog, `${u}|${t}\n`);
    if (mode === "crash") process.kill(process.pid, "SIGKILL"); // Strom weg, nachdem die Nachricht raus ist
    return { kind: "done" };
  },
  async hasReplied() { return false; },
});

if (mode === "crash") {
  setSetting("limits", { workingHours: { start: 0, end: 24, days: [0, 1, 2, 3, 4, 5, 6] }, delayMinutes: { min: 1, max: 1 } });
  const c = Number(db.prepare("INSERT INTO contacts (first_name,last_name,linkedin_url) VALUES ('A','B','https://www.linkedin.com/in/crash')").run().lastInsertRowid);
  const k = Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES ('K', ?)").run(JSON.stringify([{ type: "message", text: "Hallo" }])).lastInsertRowid);
  db.prepare("INSERT INTO enrollments (campaign_id, contact_id, next_run_at) VALUES (?,?,datetime('now','-1 minutes'))").run(k, c);
}
if (mode === "restart") engine.recoverInflight();
for (let i = 0; i < 5; i++) await withAccount(1, () => engine.tick());
const e = db.prepare("SELECT state, last_error FROM enrollments").get() as { state: string; last_error: string };
console.log(JSON.stringify(e));
