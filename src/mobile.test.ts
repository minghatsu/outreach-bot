import { test } from "node:test";
import { saveNotifySettings } from "./notify.ts";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import { db } from "./db.ts";
import { mobileRouter } from "./mobile/routes.ts";

test("Handy-Übersicht liefert Antworten und merkt sich 'erledigt'", async () => {
  const c = Number(db.prepare("INSERT INTO contacts (first_name, last_name, linkedin_url) VALUES ('Test', 'Person', 'https://www.linkedin.com/in/t')").run().lastInsertRowid);
  const k = Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES ('K', '[]')").run().lastInsertRowid);
  const e = Number(db.prepare("INSERT INTO enrollments (campaign_id, contact_id, state) VALUES (?, ?, 'replied')").run(k, c).lastInsertRowid);
  const app = express();
  app.use(express.json());
  app.use("/api/m", mobileRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/m`;
  const post = (p: string, body: unknown) => fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  try {
    let o = await (await fetch(`${base}/overview`)).json();
    assert.equal(o.replies.length, 1);
    assert.equal(o.replies[0].handled_at, null);
    assert.equal(o.campaigns[0].replied, 1);
    assert.ok("invite" in o.usage && "quota" in o.usage.invite);
    for (const t of ["visit", "invite", "message", "email", "follow", "like", "endorse", "react"]) assert.ok(typeof o.usage[t]?.quota === "number", `Kontingent für ${t} fehlt (die Handy-Planerkarte listet alle Aktionen)`);
    assert.equal((await post(`/replies/${e}/handled`, {})).status, 200);
    o = await (await fetch(`${base}/overview`)).json();
    assert.ok(o.replies[0].handled_at);
    assert.equal((await post(`/replies/${e}/handled`, { done: false })).status, 200);
    o = await (await fetch(`${base}/overview`)).json();
    assert.equal(o.replies[0].handled_at, null);
    assert.equal((await post(`/replies/999999/handled`, {})).status, 400);
  } finally { server.close(); }
});

test("Android-Meldungen: erst Nummer, dann nur neue eingegangene Nachrichten", async () => {
  const conv = Number(db.prepare("INSERT INTO inbox_conversations (channel, thread_key, counterpart_name, subject, last_at) VALUES ('linkedin', 'li:notify-test', 'Eva Test', '', datetime('now'))").run().lastInsertRowid);
  const add = (dir: string, body: string, ext: string) => Number(db.prepare("INSERT INTO inbox_messages (conversation_id, external_id, direction, body, at) VALUES (?, ?, ?, ?, datetime('now'))").run(conv, ext, dir, body).lastInsertRowid);
  const app = express();
  app.use("/api/m", mobileRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/m`;
  try {
    const first = await (await fetch(`${base}/notify`)).json();
    assert.deepEqual(first.items, []);
    add("out", "eigene Nachricht", "n:out");
    const id = add("in", "Hallo,\n  danke!", "n:in");
    const r = await (await fetch(`${base}/notify?after=${first.latest}`)).json();
    assert.equal(r.total, 1);
    assert.equal(r.items[0].id, id);
    assert.equal(r.items[0].name, "Eva Test");
    assert.equal(r.items[0].text, "Hallo, danke!");
    assert.equal(r.latest, id);
    assert.equal((await (await fetch(`${base}/notify?after=${r.latest}`)).json()).total, 0);
    // Vorschau aus: die App bekommt weder Namen noch Text, nur neutrale Texte
    saveNotifySettings({ showPreview: false });
    const id2 = add("in", "Streng geheim", "n:in2");
    const id3 = add("in", "Noch mehr", "n:in3");
    const one = await (await fetch(`${base}/notify?after=${id2 - 1}`)).json();
    const many = await (await fetch(`${base}/notify?after=${id2 - 1}`)).json();
    assert.equal(many.total, 2);
    assert.ok(!JSON.stringify(many).match(/Eva|geheim|Noch mehr/));
    assert.equal(many.latest, id3);
    assert.equal(one.items.length, 1);
    const single = await (await fetch(`${base}/notify?after=${id3 - 1}`)).json();
    assert.equal(single.total, 1);
    assert.equal(single.items[0].name, "Neue Nachricht");
    assert.ok(!JSON.stringify(single).match(/Eva|Noch mehr/));
  } finally { saveNotifySettings({ showPreview: true }); server.close(); }
});
