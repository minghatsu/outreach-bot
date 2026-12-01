import "./ai/test-env.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { db } from "./db.ts";
import { eraseContact, exportContact } from "./privacy.ts";

test("Kontakt exportieren und vollständig löschen", () => {
  const id = Number(db.prepare("INSERT INTO contacts (first_name, last_name, email) VALUES ('Erika', 'Test', 'erika@example.org')").run().lastInsertRowid);
  db.prepare("INSERT INTO actions (type, ok, detail, contact_id) VALUES ('message', 1, 'Hallo Erika', ?)").run(id);
  const conv = Number(db.prepare("INSERT INTO inbox_conversations (channel, thread_key, contact_id, counterpart_name) VALUES ('linkedin', 'li:privacy-test', ?, 'Erika Test')").run(id).lastInsertRowid);
  db.prepare("INSERT INTO inbox_messages (conversation_id, external_id, direction, body, at) VALUES (?, 'privacy-1', 'in', 'geheim', datetime('now'))").run(conv);
  db.prepare("INSERT INTO appointments (title, contact_id, contact_name) VALUES ('Call', ?, 'Erika Test')").run(id);
  db.prepare("INSERT OR REPLACE INTO unsubscribes (email) VALUES ('erika@example.org')").run();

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
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM inbox_messages WHERE external_id = 'privacy-1'").get() as { n: number }).n, 0);
  // Sperrliste bleibt
  assert.ok(db.prepare("SELECT 1 FROM unsubscribes WHERE email = 'erika@example.org'").get());
});
