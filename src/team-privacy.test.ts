import "./ai/test-env.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { db, setSetting } from "./db.ts";
import { audit, auditLabel, listAudit, pruneAudit } from "./audit.ts";
import { countDue, runRetention } from "./privacy.ts";
import { acceptInvite, createInvite, inviteInfo, listInvites, revokeInvite, verifyUser } from "./users.ts";
import { allowed, canonPath } from "./team.ts";

const RUN = Math.random().toString(36).slice(2, 8);
const mk = (name: string, extra = "", created = "datetime('now', '-30 months')") =>
  Number(db.prepare(`INSERT INTO contacts (first_name, last_name, email, created_at ${extra ? "," + extra.split("=")[0] : ""}) VALUES (?, 'Frist', ?, ${created} ${extra ? "," + extra.split("=")[1] : ""})`).run(name, `${name.toLowerCase()}-${RUN}@example.org`).lastInsertRowid);

test("Aufbewahrungsfrist löscht nur stille Kontakte und protokolliert ohne Namen", () => {
  const stale = mk(`Alt${RUN}`);
  db.prepare("INSERT INTO actions (type, ok, contact_id, at) VALUES ('invite', 1, ?, datetime('now', '-29 months'))").run(stale);
  const fresh = mk(`Neu${RUN}`, "", "datetime('now')");
  const replied = mk(`Antwort${RUN}`);
  db.prepare("UPDATE contacts SET replied_at = datetime('now', '-29 months') WHERE id = ?").run(replied);
  const blocked = mk(`Gesperrt${RUN}`);
  db.prepare("UPDATE contacts SET do_not_contact = 1 WHERE id = ?").run(blocked);
  const declined = mk(`Absage${RUN}`);
  db.prepare("UPDATE contacts SET status = 'not_interested' WHERE id = ?").run(declined);
  const finalized = mk(`Fertig${RUN}`);
  db.prepare("UPDATE contacts SET status = 'finalized' WHERE id = ?").run(finalized);
  const unlinked = mk(`Lose${RUN}`);
  const conv = Number(db.prepare("INSERT INTO inbox_conversations (account_id, channel, thread_key, counterpart_address) VALUES (1, 'email', ?, ?)").run(`tk-${RUN}`, `lose${RUN}-${RUN}@example.org`).lastInsertRowid);
  db.prepare("INSERT INTO inbox_messages (conversation_id, external_id, direction, at) VALUES (?, ?, 'in', datetime('now', '-29 months'))").run(conv, `ex-${RUN}`);
  const never = mk(`Nie${RUN}`); // nie angeschrieben, nur importiert
  const active = mk(`Laufend${RUN}`);
  const camp = Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES ('K', '[]')").run().lastInsertRowid);
  db.prepare("INSERT INTO enrollments (campaign_id, contact_id, state) VALUES (?, ?, 'active')").run(camp, active);
  const recent = mk(`Aktion${RUN}`);
  db.prepare("INSERT INTO actions (type, ok, contact_id) VALUES ('message', 1, ?)").run(recent);
  const mailed = mk(`Mail${RUN}`);
  db.prepare("INSERT INTO email_inbound (key, account, from_email, kind) VALUES (?, 'x', ?, 'reply')").run(`ret-${RUN}`, `mail${RUN}-${RUN}@example.org`.toLowerCase());

  for (const id of [replied, blocked, mailed, declined, finalized, unlinked]) db.prepare("INSERT INTO actions (type, ok, contact_id, at) VALUES ('invite', 1, ?, datetime('now', '-29 months'))").run(id);
  setSetting("retention_months", 0);
  assert.equal(runRetention(), 0, "aus = nichts passiert");
  assert.ok(db.prepare("SELECT 1 FROM contacts WHERE id = ?").get(stale));

  assert.ok(countDue(12) >= 1);
  setSetting("retention_months", 12);
  runRetention();
  const exists = (id: number) => db.prepare("SELECT 1 FROM contacts WHERE id = ?").get(id) !== undefined;
  assert.equal(exists(stale), false);
  for (const id of [fresh, replied, blocked, active, recent, mailed, never, declined, finalized, unlinked]) assert.ok(exists(id), `Kontakt ${id} bleibt`);
  const log = listAudit({ kind: "erase", limit: 500 }).find((r) => r.text.includes(`Kontakt ${stale} `));
  assert.ok(log);
  assert.equal(log.who, "Automatik");
  assert.doesNotMatch(log.text, new RegExp(`Alt${RUN}`));
  setSetting("retention_months", 0);
});

test("Einladung: einmal nutzbar, Name und Rolle stehen fest, Link wird nicht gespeichert", () => {
  const name = `Anna${RUN}`;
  const inv = createInvite({ name, role: "member", accounts: [1] });
  assert.deepEqual(inviteInfo(inv.token), { name, role: "member" });
  assert.equal(inviteInfo("x".repeat(43)), null);
  assert.throws(() => createInvite({ name, role: "member" }), /schon eine Einladung/);
  assert.throws(() => acceptInvite(inv.token, "kurz"), /mindestens/);
  assert.equal(listInvites().length >= 1, true, "zu kurzes Passwort verbraucht den Link nicht");
  const user = acceptInvite(inv.token, "ein-langes-passwort");
  assert.equal(user.role, "member");
  assert.equal(verifyUser(name, "ein-langes-passwort")?.id, user.id);
  assert.throws(() => acceptInvite(inv.token, "ein-langes-passwort"), /abgelaufen oder schon benutzt/);
  assert.throws(() => createInvite({ name, role: "member" }), /gibt es schon/);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM invites WHERE token_hash = ?").get(inv.token) as { n: number }).n, 0, "Link steht nie im Klartext in der Datenbank");
});

test("Einladung: abgelaufen und zurückgezogen", () => {
  const a = createInvite({ name: `Bert${RUN}`, role: "viewer" });
  db.prepare("UPDATE invites SET expires_at = datetime('now', '-1 minute') WHERE id = ?").run(a.id);
  assert.equal(inviteInfo(a.token), null);
  const b = createInvite({ name: `Cara${RUN}`, role: "viewer" });
  revokeInvite(b.id);
  assert.equal(inviteInfo(b.token), null);
});

test("Protokoll: Löschnachweise bleiben, anderes wird nach 12 Monaten entfernt", () => {
  audit("Test", "data", `alt-${RUN}`); audit("Test", "erase", `alt-erase-${RUN}`);
  db.prepare("UPDATE audit_log SET at = datetime('now', '-13 months') WHERE text IN (?, ?)").run(`alt-${RUN}`, `alt-erase-${RUN}`);
  pruneAudit();
  const texts = listAudit({ who: "Test", limit: 500 }).map((r) => r.text);
  assert.ok(!texts.includes(`alt-${RUN}`));
  assert.ok(texts.includes(`alt-erase-${RUN}`));
});

test("Protokoll-Beschriftung und Rechte für Aktivität und Datenschutz", () => {
  assert.deepEqual(auditLabel("DELETE", "/api/contacts/7"), { kind: "erase", text: "Kontakt 7 mit allen Daten gelöscht" });
  assert.equal(auditLabel("GET", "/api/contacts"), null);
  for (const p of ["/api/team/activity", "/api/privacy", "/api/privacy/retention"]) {
    assert.ok(allowed("owner", "GET", canonPath(p)));
    for (const role of ["admin", "member", "viewer"] as const) assert.equal(allowed(role, "GET", canonPath(p)), false, `${role} ${p}`);
  }
  assert.throws(() => createInvite({ name: "Automatik", role: "viewer" }), /reserviert/);
  assert.equal(allowed("admin", "POST", canonPath("/api/Team/Users/Invite")), false);
});
