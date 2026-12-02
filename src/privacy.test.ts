import "./ai/test-env.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { db } from "./db.ts";
import { eraseContact, exportContact } from "./privacy.ts";

// Testdaten-Ordner bleibt zwischen Läufen bestehen: alle festen Werte bekommen eine Lauf-Kennung
const RUN = Math.random().toString(36).slice(2, 8);

test("Kontakt exportieren und vollständig löschen", () => {
  const id = Number(db.prepare(`INSERT INTO contacts (first_name, last_name, email) VALUES ('Erika', 'Test', 'erika-${RUN}@example.org')`).run().lastInsertRowid);
  db.prepare("INSERT INTO actions (type, ok, detail, contact_id) VALUES ('message', 1, 'Hallo Erika', ?)").run(id);
  const conv = Number(db.prepare(`INSERT INTO inbox_conversations (channel, thread_key, contact_id, counterpart_name) VALUES ('linkedin', 'li:privacy-test-${RUN}', ?, 'Erika Test')`).run(id).lastInsertRowid);
  db.prepare(`INSERT INTO inbox_messages (conversation_id, external_id, direction, body, at) VALUES (?, 'privacy-1-${RUN}', 'in', 'geheim', datetime('now'))`).run(conv);
  db.prepare("INSERT INTO appointments (title, contact_id, contact_name) VALUES ('Call', ?, 'Erika Test')").run(id);
  db.prepare(`INSERT OR REPLACE INTO unsubscribes (email) VALUES ('erika-${RUN}@example.org')`).run();

  const dump = exportContact(id, 1);
  assert.ok(dump);
  assert.match(JSON.stringify(dump), /geheim/);
  assert.match(JSON.stringify(dump), /Hallo Erika/);
  assert.equal(dump.auf_sperrliste, true);
  assert.equal(exportContact(id, 2), null, "fremdes Konto sieht nichts");

  assert.equal(eraseContact(id, 2), false, "fremdes Konto darf nicht löschen");
  assert.equal(eraseContact(id, 1), true);
  for (const [t, col] of [["contacts", "id"], ["actions", "contact_id"], ["inbox_conversations", "contact_id"], ["appointments", "contact_id"]]) {
    assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${col} = ?`).get(id) as { n: number }).n, 0, t);
  }
  assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM inbox_messages WHERE external_id = 'privacy-1-${RUN}'`).get() as { n: number }).n, 0);
  // Sperrliste bleibt
  assert.ok(db.prepare(`SELECT 1 FROM unsubscribes WHERE email = 'erika-${RUN}@example.org'`).get());
});

test("geteilte Adresse: Protokolle anderer Konten bleiben unberührt", () => {
  db.prepare("INSERT OR IGNORE INTO accounts (id, name) VALUES (2, 'Team B')").run();
  const mk = (acc: number) => Number(db.prepare(`INSERT INTO contacts (first_name, last_name, email, linkedin_url, account_id) VALUES ('Max', 'Geteilt', 'geteilt-${RUN}@example.org', ?, ?)`).run(`https://www.linkedin.com/in/geteilt-${RUN}-${acc}`, acc).lastInsertRowid);
  const a = mk(1); mk(2);
  db.prepare(`INSERT INTO email_inbound (key, account, from_email, kind) VALUES ('privacy-k1-${RUN}', 'x', 'geteilt-${RUN}@example.org', 'reply')`).run();
  db.prepare(`INSERT INTO email_messages (account, to_email, message_id, subject, root_subject, unsub_token) VALUES ('x', 'geteilt-${RUN}@example.org', 'privacy-m1-${RUN}', 'Betreff B', 'Betreff B', 't')`).run();
  assert.deepEqual(exportContact(a, 1)!.gesendete_mails, [], "keine Mailprotokolle, die auch einem anderen Konto gehören könnten");
  assert.equal(eraseContact(a, 1), true);
  assert.ok(db.prepare(`SELECT 1 FROM email_inbound WHERE key = 'privacy-k1-${RUN}'`).get(), "Eingangsprotokoll bleibt");
});

test("Unterhaltung nur über Mailadresse verknüpft wird mit erfasst, fremdes Konto nicht", () => {
  const id = Number(db.prepare(`INSERT INTO contacts (first_name, last_name, email) VALUES ('Nur', 'Adresse', 'nuradresse-${RUN}@example.org')`).run().lastInsertRowid);
  const mk = (key: string, acc: number) => Number(db.prepare(`INSERT INTO inbox_conversations (channel, thread_key, counterpart_address, account_id) VALUES ('email', ?, 'NurAdresse-${RUN}@example.org', ?)`).run(key, acc).lastInsertRowid);
  const own = mk(`privacy-addr-1-${RUN}`, 1), other = mk(`privacy-addr-2-${RUN}`, 2);
  db.prepare(`INSERT INTO inbox_messages (conversation_id, external_id, direction, body, at) VALUES (?, 'privacy-addr-m1-${RUN}', 'in', 'nur adresse', datetime('now'))`).run(own);
  assert.match(JSON.stringify(exportContact(id, 1)), /nur adresse/);
  eraseContact(id, 1);
  assert.equal(db.prepare("SELECT 1 FROM inbox_conversations WHERE id = ?").get(own), undefined);
  assert.ok(db.prepare("SELECT 1 FROM inbox_conversations WHERE id = ?").get(other), "Konto 2 bleibt");
});

test("Löschen entfernt wartende Mails, Webhook-Kopien; Export nennt Notizen und Postausgang", async () => {
  const outbox = await import("./mailclient/outbox.ts");
  const addr = `weg-${RUN}@example.org`;
  const id = Number(db.prepare(`INSERT INTO contacts (first_name, last_name, email) VALUES ('Weg', 'Damit', ?)`).run(addr).lastInsertRowid);
  db.prepare("INSERT INTO contact_notes (contact_id, account_id, body, author) VALUES (?, 1, 'Notiz-geheim', 'x')").run(id);
  const m = { to: [addr], cc: [], bcc: [], subject: "Hallo Weg", text: "Text" } as never;
  const q = outbox.enqueue("a@example.de", m, Buffer.from("Subject: Hallo\r\n\r\nText"), Date.now() + 3_600_000);
  const other = outbox.enqueue("a@example.de", { ...(m as object), to: ["anderer@example.org"] } as never, Buffer.from("x"), Date.now() + 3_600_000);
  const hook = Number(db.prepare("INSERT INTO integration_webhooks (name, url, events_json) VALUES ('t', 'https://example.org/', '[]')").run().lastInsertRowid);
  db.prepare("INSERT INTO integration_deliveries (webhook_id, event, payload_json) VALUES (?, 'replied', ?)").run(hook, JSON.stringify({ contact: { id, full_name: "Weg Damit" } }));
  const dump = JSON.stringify(exportContact(id, 1));
  assert.match(dump, /Notiz-geheim/);
  assert.match(dump, /Hallo Weg/);
  assert.equal(eraseContact(id, 1), true);
  assert.equal(db.prepare("SELECT 1 FROM mail_outbox WHERE id = ?").get(q), undefined, "wartende Mail entfernt");
  assert.ok(db.prepare("SELECT 1 FROM mail_outbox WHERE id = ?").get(other), "Mail an andere bleibt");
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM integration_deliveries WHERE webhook_id = ?").get(hook) as { n: number }).n, 0);
});

test("Aufräumen: alte erledigte Einträge und liegen gebliebene Mail-Dateien verschwinden", async () => {
  const outbox = await import("./mailclient/outbox.ts");
  const m = { to: [`alt-${RUN}@example.org`], cc: [], bcc: [], subject: "Alt", text: "T" } as never;
  const old = outbox.enqueue("a@example.de", m, Buffer.from("x"), Date.now());
  db.prepare("UPDATE mail_outbox SET status = 'failed', done_at = ? WHERE id = ?").run(Date.now() - 40 * 86400_000, old);
  const fresh = outbox.enqueue("a@example.de", m, Buffer.from("x"), Date.now());
  db.prepare("UPDATE mail_outbox SET status = 'failed', done_at = ? WHERE id = ?").run(Date.now(), fresh);
  outbox.pruneOutbox();
  assert.equal(db.prepare("SELECT 1 FROM mail_outbox WHERE id = ?").get(old), undefined);
  assert.ok(db.prepare("SELECT 1 FROM mail_outbox WHERE id = ?").get(fresh), "frisch gescheiterte bleiben (Wiederholen möglich)");
});
