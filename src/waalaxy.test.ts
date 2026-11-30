// Waalaxy-Import und Schutz vor Doppelansprache (LinkedIn ist eine Attrappe)
process.env.DATA_DIR = ".test-data/waalaxy-" + process.pid;
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

const { db, setSetting } = await import("./db.ts");
const li = await import("./linkedin.ts");
const engine = await import("./engine.ts");
const { parseCsv } = await import("./csv.ts");
const { importWaalaxy, isWaalaxyExport } = await import("./waalaxy.ts");
assert.match(process.env.DATA_DIR!, /\.test-data/);
after(() => rmSync(process.env.DATA_DIR!, { recursive: true, force: true }));

const calls: string[] = [];
li.__setLinkedInDriver({
  async visitProfile(u) { calls.push("visit " + u); return { kind: "done" }; },
  async sendInvite(u) { calls.push("invite " + u); return { kind: "done" }; },
  async isConnected(u) { calls.push("check " + u); return { kind: "done", connected: true }; },
  async sendMessage(u) { calls.push("message " + u); return { kind: "done" }; },
  async hasReplied() { return false; },
});

const HEAD = "firstName,lastName,gender,state,occupation,job_title,location,linkedinEmail,proEmail,phoneNumbers,prospectList,linkedinUrl,premium,jobSeeker,profileStatus,messageSent,messageReplied,connectedAt,firstMessageAt,lastLinkedinReplyDate,lastReplyDetectedDate,connectionRequestDate,profilePictureUrl,tags,company_name";
const CSV = [
  HEAD,
  'Anna,Alt,female,interested,Creative Director,"Creative Director | Branding, Konzept",Köln,anna@example.de,,0221,Werbeagenturen NRW,https://www.linkedin.com/in/anna-alt,No,No,connected,Yes,Yes,2026-11-07,2026-11-08,2026-11-08,,2026-11-07,https://media.licdn.com/a.jpg,,Alt GmbH',
  "Bernd,Neu,male,none,Texter,Texter,Berlin,,,,Werbeagenturen Berlin,https://www.linkedin.com/in/bernd-neu,No,No,not_connected,No,No,,,,,,,,",
  "Cem,Offen,male,none,Grafiker,,Bonn,,,,Werbeagenturen NRW,https://www.linkedin.com/in/cem-offen,No,No,pending,No,No,,,,,2026-11-01,,,",
  "Dora,Desinteresse,female,not_interested,PR,,Hamburg,,,,Werbeagenturen NRW,https://www.linkedin.com/in/dora-d,No,No,not_connected,No,No,,,,,,,,",
  "Kein,Link,male,none,x,,,,,,Liste,,No,No,,No,No,,,,,,,,",
].join("\r\n");

test("Waalaxy-Datei wird erkannt und importiert: Liste, Status, Vorgeschichte", () => {
  const rows = parseCsv(CSV);
  assert.ok(isWaalaxyExport(rows));
  const r = importWaalaxy(rows);
  assert.deepEqual([r.created, r.updated, r.skipped, r.alreadyContacted], [4, 0, 1, 2]);
  assert.equal(r.lists["Werbeagenturen NRW"], 3);
  const a = db.prepare("SELECT * FROM contacts WHERE linkedin_url = 'https://www.linkedin.com/in/anna-alt/'").get() as any;
  assert.equal(a.tags, "Werbeagenturen NRW"); assert.equal(a.status, "interested"); assert.equal(a.connection, "connected");
  assert.equal(a.messaged_at, "2026-11-08"); assert.equal(a.replied_at, "2026-11-08"); assert.equal(a.company, "Alt GmbH");
  assert.equal(a.position, "Creative Director"); assert.match(a.headline, /Branding, Konzept/); assert.equal(a.region, "Köln");
  // erneuter Import legt nichts doppelt an
  const r2 = importWaalaxy(rows);
  assert.deepEqual([r2.created, r2.updated], [0, 4]);
});

test("Schutz: schon Angeschriebene, Verbundene und Desinteressierte bekommen nichts doppelt", async () => {
  setSetting("limits", { workingHours: { start: 0, end: 24, days: [0, 1, 2, 3, 4, 5, 6] } });
  const k = Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES ('T', ?)").run(JSON.stringify([
    { type: "invite" }, { type: "message", text: "Hallo" },
  ])).lastInsertRowid);
  for (const row of db.prepare("SELECT id FROM contacts WHERE source = 'waalaxy'").all() as { id: number }[]) {
    db.prepare("INSERT INTO enrollments (campaign_id, contact_id, next_run_at) VALUES (?, ?, datetime('now','-1 minutes'))").run(k, row.id);
  }
  for (let i = 0; i < 12; i++) { db.prepare("UPDATE enrollments SET next_run_at=datetime('now','-1 minutes') WHERE state='active'").run(); await engine.tick(); }
  const st = (url: string) => db.prepare("SELECT e.state, e.last_error FROM enrollments e JOIN contacts c ON c.id = e.contact_id WHERE c.linkedin_url = ?").get(url) as any;
  // Anna: verbunden → Einladung übersprungen, dann hat sie früher geantwortet → keine Nachricht
  assert.equal(st("https://www.linkedin.com/in/anna-alt/").state, "replied");
  // Cem: Einladung schon offen → nicht erneut einladen
  assert.ok(!calls.some((c) => c.startsWith("invite https://www.linkedin.com/in/cem-offen/")));
  // Dora: kein Interesse → gar nichts
  assert.ok(!calls.some((c) => c.includes("dora-d")));
  assert.equal(st("https://www.linkedin.com/in/dora-d/").state, "skipped");
  // Bernd ist unbelastet und wird normal eingeladen
  assert.ok(calls.includes("invite https://www.linkedin.com/in/bernd-neu/"));
  assert.ok(!calls.some((c) => c.startsWith("message https://www.linkedin.com/in/anna-alt/")));
});

test("Dubletten: Posteingangs-Kontakt wird in den Waalaxy-Kontakt übernommen, Unterhaltung zieht um", async () => {
  const { mergeDuplicates } = await import("./merge.ts");
  const w = db.prepare("SELECT id FROM contacts WHERE linkedin_url = 'https://www.linkedin.com/in/anna-alt/'").get() as { id: number };
  const old = Number(db.prepare("INSERT INTO contacts (first_name,last_name,company,linkedin_url,email,tags) VALUES ('Anna','Alt','alt gmbh','https://www.linkedin.com/in/ACoAAB123456789/','anna@alt.de','Messe')").run().lastInsertRowid);
  db.prepare("UPDATE contacts SET company = 'Texte AG' WHERE linkedin_url = 'https://www.linkedin.com/in/bernd-neu/'").run();
  // Fremder Kontakt mit gleichem Namen, aber anderer Firma: wird nicht angefasst
  const other = Number(db.prepare("INSERT INTO contacts (first_name,last_name,company,linkedin_url) VALUES ('Bernd','Neu','Ganz Andere AG','https://www.linkedin.com/in/ACoAAB999999999/')").run().lastInsertRowid);
  db.prepare("INSERT INTO inbox_conversations (channel, thread_key, contact_id, counterpart_name, counterpart_address) VALUES ('linkedin','t-1',?, 'Anna Alt','https://www.linkedin.com/in/ACoAAB123456789/')").run(old);
  assert.deepEqual(mergeDuplicates(true), { merged: 1, skipped: 1, ambiguous: 0 });
  const r = mergeDuplicates();
  assert.equal(r.merged, 1);
  assert.equal(db.prepare("SELECT 1 FROM contacts WHERE id = ?").get(old), undefined);
  assert.ok(db.prepare("SELECT 1 FROM contacts WHERE id = ?").get(other));
  const conv = db.prepare("SELECT contact_id, counterpart_address FROM inbox_conversations WHERE thread_key = 't-1'").get() as any;
  assert.equal(conv.contact_id, w.id); assert.equal(conv.counterpart_address, "https://www.linkedin.com/in/anna-alt/");
  const a = db.prepare("SELECT email, tags, messaged_at FROM contacts WHERE id = ?").get(w.id) as any;
  assert.equal(a.email, "anna@example.de"); assert.equal(a.tags, "Werbeagenturen NRW, Messe"); assert.equal(a.messaged_at, "2026-11-08");
});
