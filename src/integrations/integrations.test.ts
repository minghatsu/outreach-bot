import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import { rmSync } from "node:fs";

// Eigene Test-Datenbank. Muss VOR dem Laden von db.ts gesetzt sein; statische Importe würden
// vorgezogen und sonst die echte Datenbank in data/ benutzen.
const dir = `.test-data-integrations-${process.pid}`;
process.env.DATA_DIR = dir;
const { db, logAction } = await import("../db.ts");
const { collectEvents, eventFromAction } = await import("./events.ts");
const { contactsCsv, csvCell } = await import("./export.ts");
const { enqueue, deliverDue, sign } = await import("./webhooks.ts");

after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

const contact = Number(db.prepare(
  "INSERT INTO contacts (first_name, last_name, company, linkedin_url, email) VALUES ('Anna','Muster','ACME; GmbH','https://www.linkedin.com/in/anna/','anna@example.com')",
).run().lastInsertRowid);
const campaign = Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES ('Test', '[]')").run().lastInsertRowid);
const enrollment = Number(db.prepare("INSERT INTO enrollments (campaign_id, contact_id) VALUES (?, ?)").run(campaign, contact).lastInsertRowid);

test("Aktionen werden richtig zugeordnet", () => {
  const base = { id: 1, contact_id: 1, campaign_id: 1, ok: 1, at: "" };
  assert.equal(eventFromAction({ ...base, type: "invite", detail: "Einladung gesendet" }), "invite_sent");
  assert.equal(eventFromAction({ ...base, type: "invite", detail: "bereits vernetzt" }), null);
  assert.equal(eventFromAction({ ...base, type: "visit", detail: "Einladung angenommen" }), "invite_accepted");
  assert.equal(eventFromAction({ ...base, type: "visit", detail: "visit" }), null);
  assert.equal(eventFromAction({ ...base, type: "email", detail: "x", ok: 0 }), null);
});

test("Erststart verschickt keine Historie, danach Ereignisse aus actions und enrollments", () => {
  logAction("invite", true, "alt", contact, campaign);
  assert.deepEqual(collectEvents(), []);

  logAction("visit", true, "Einladung angenommen", contact, campaign);
  db.prepare("UPDATE enrollments SET state='replied', last_error='Antwort per E-Mail' WHERE id=?").run(enrollment);
  const ev = collectEvents();
  assert.deepEqual(ev.map((e) => e.type), ["invite_accepted", "replied"]);
  assert.equal(ev[1].channel, "email");
  assert.deepEqual(collectEvents(), []); // nichts doppelt
});

test("CSV-Export mit Status und Excel-Schutz", () => {
  const { csv, count } = contactsCsv({ milestone: "replied" });
  assert.equal(count, 1);
  assert.ok(csv.startsWith("﻿Vorname;Nachname;Firma"));
  assert.ok(csv.includes('"ACME; GmbH"'));
  assert.ok(csv.includes(";geantwortet;"));
  assert.equal(csvCell("=HYPERLINK(1)", ";"), "'=HYPERLINK(1)");
  assert.equal(contactsCsv({ milestone: "accepted", state: "active" }).count, 0);
});

test("Webhook wird mit Signatur zugestellt und bei Fehler wiederholt", async () => {
  const received: { body: string; sig?: string }[] = [];
  let fail = true;
  const server = createServer((req: IncomingMessage, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      received.push({ body, sig: req.headers["x-outreach-signature"] as string });
      res.statusCode = fail ? 500 : 200;
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const hook = Number(db.prepare(
    "INSERT INTO integration_webhooks (name, kind, url, secret, events_json) VALUES ('t','webhook',?, 'geheim', '[\"replied\"]')",
  ).run(`http://127.0.0.1:${port}/`).lastInsertRowid);

  const n = enqueue([
    { type: "replied", occurredAt: new Date().toISOString(), contactId: contact, campaignId: campaign, detail: "x", channel: "linkedin" },
    { type: "email_sent", occurredAt: new Date().toISOString(), contactId: contact, campaignId: campaign, detail: null },
  ]);
  assert.equal(n, 1); // email_sent ist nicht abonniert

  await deliverDue();
  let d = db.prepare("SELECT * FROM integration_deliveries WHERE webhook_id = ?").get(hook) as any;
  assert.equal(d.status, "pending");
  assert.equal(d.attempts, 1);

  fail = false;
  db.prepare("UPDATE integration_deliveries SET next_attempt_at = datetime('now', '-1 minute')").run();
  await deliverDue();
  d = db.prepare("SELECT * FROM integration_deliveries WHERE webhook_id = ?").get(hook) as any;
  assert.equal(d.status, "sent");

  const last = received.at(-1)!;
  const payload = JSON.parse(last.body);
  assert.equal(payload.contact.email, "anna@example.com");
  assert.equal(payload.campaign.name, "Test");
  assert.equal(last.sig, sign("geheim", last.body));
  server.close();
});

test("Webhook-Adressen: nicht auf den Bot selbst, nicht auf Cloud-Metadaten", async () => {
  const { webhookUrlProblem } = await import("./webhooks.ts");
  const noDns = async () => ["93.184.216.34"];
  assert.match((await webhookUrlProblem("http://127.0.0.1:3000/api/keys", noDns))!, /Bot selbst/);
  assert.match((await webhookUrlProblem("http://localhost:3001/", noDns))!, /Bot selbst/);
  assert.match((await webhookUrlProblem("http://[::1]:3000/", noDns))!, /Bot selbst/);
  assert.match((await webhookUrlProblem("http://169.254.169.254/latest", noDns))!, /nicht erlaubt/);
  assert.match((await webhookUrlProblem("http://[::ffff:127.0.0.1]:3000/", noDns))!, /Bot selbst/);
  assert.match((await webhookUrlProblem("http://[::ffff:169.254.169.254]/", noDns))!, /nicht erlaubt/);
  assert.match((await webhookUrlProblem("http://2130706433:3000/", noDns))!, /Bot selbst/);
  assert.match((await webhookUrlProblem("https://rebind.example:3000/", async () => ["::ffff:7f00:1"]))!, /Bot selbst/);
  assert.match((await webhookUrlProblem("http://x:3000/", async () => ["127.0.0.1"]))!, /Bot selbst/);
  assert.match((await webhookUrlProblem("https://user:pw@example.org/", noDns))!, /Zugangsdaten/);
  assert.equal(await webhookUrlProblem("http://localhost:5678/webhook", noDns), null, "eigenes n8n auf dem PC bleibt möglich");
  assert.equal(await webhookUrlProblem("https://hooks.zapier.com/x", noDns), null);
});
