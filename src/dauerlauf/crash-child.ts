// Hilfsprogramm für dauerlauf.test.ts und chaos.test.ts: simuliert einen Absturz mitten im Senden und den Neustart danach.
// Aufruf: crash-child.ts <crash | crash-saving | restart> [message | invite | email]
//   crash        Strom weg, nachdem die Aktion raus ist
//   crash-saving Strom weg, mitten im Speichern des Ergebnisses
import { appendFileSync } from "node:fs";
import path from "node:path";

const mode = process.argv[2];
const type = process.argv[3] ?? "message";
const dir = process.env.DATA_DIR!;
const sentLog = path.join(dir, "gesendet.log");
const { db, setSetting } = await import("../db.ts");
const li = await import("../linkedin.ts");
const mail = await import("../email.ts");
const engine = await import("../engine.ts");
const { withAccount } = await import("../scope.ts");

const kill = () => process.kill(process.pid, "SIGKILL");
const out = (what: string) => {
  appendFileSync(sentLog, `${what}\n`);
  if (mode === "crash") kill();
};

li.__setLinkedInDriver({
  async visitProfile() { return { kind: "done" }; },
  async sendInvite(u) { out(`invite|${u}`); return { kind: "done" }; },
  async isConnected() { return { kind: "done", connected: true }; },
  async sendMessage(u, t) { out(`${u}|${t}`); return { kind: "done" }; },
  async hasReplied() { return false; },
});
mail.__setTransportFactory(() => ({
  async sendMail(o: { to: string }) { out(`mail|${o.to}`); return {}; },
  async verify() { return true; },
}) as never);

if (mode === "crash" || mode === "crash-saving") {
  setSetting("limits", { workingHours: { start: 0, end: 24, days: [0, 1, 2, 3, 4, 5, 6] }, delayMinutes: { min: 1, max: 1 } });
  const c = Number(db.prepare("INSERT INTO contacts (first_name,last_name,linkedin_url,email) VALUES ('A','B','https://www.linkedin.com/in/crash','crash@beispiel.de')").run().lastInsertRowid);
  const step = type === "invite" ? { type: "invite" } : type === "email" ? { type: "email", subject: "Hi", text: "Hallo" } : { type: "message", text: "Hallo" };
  const k = Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES ('K', ?)").run(JSON.stringify([step])).lastInsertRowid);
  db.prepare("INSERT INTO enrollments (campaign_id, contact_id, next_run_at) VALUES (?,?,datetime('now','-1 minutes'))").run(k, c);
}
if (mode === "crash-saving") {
  // Der Strom fällt aus, sobald das Ergebnis eingetragen wird (nur für diese Verbindung, bleibt nicht in der Datei)
  db.function("boom", () => { kill(); return 1; });
  db.exec("CREATE TEMP TRIGGER boom AFTER INSERT ON main.actions BEGIN SELECT boom(); END");
}
if (mode === "restart") engine.recoverInflight();
for (let i = 0; i < 5; i++) await withAccount(1, () => engine.tick());
const e = db.prepare("SELECT state, last_error FROM enrollments").get() as { state: string; last_error: string };
const counted = (db.prepare("SELECT COUNT(*) AS n FROM actions WHERE ok = 1").get() as { n: number }).n;
console.log(JSON.stringify({ ...e, counted }));
