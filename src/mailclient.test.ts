import { test } from "node:test";
import assert from "node:assert/strict";
import { dedupeRoles, roleOf, sortFolders, wrapMailHtml, prefixSubject, safeFilename, hasRemoteContent } from "./mailclient/folders.ts";
import * as im from "./mailclient/imap.ts";
import * as outbox from "./mailclient/outbox.ts";
import { FakeBox, fakeFactory } from "./mailclient/fake-imap.ts";
import { __setTransportFactory } from "./email.ts";
import { loadAccounts } from "./email/accounts.ts";
import { db } from "./db.ts";

process.env.MAIL_USER = "me@example.com";
process.env.MAIL_PASSWORD = "x";

test("Ordner-Rollen und Sortierung", () => {
  assert.equal(roleOf({ path: "INBOX", name: "INBOX" }), "inbox");
  assert.equal(roleOf({ path: "Gesendete Objekte", name: "Gesendete Objekte" }), "sent");
  assert.equal(roleOf({ path: "Papierkorb", name: "Papierkorb" }), "trash");
  assert.equal(roleOf({ path: "X", name: "X", specialUse: "\\Junk" }), "junk");
  const s = sortFolders([{ role: "trash" as const, label: "P" }, { role: "other" as const, label: "Kunden" }, { role: "inbox" as const, label: "I" }]);
  assert.deepEqual(s.map((x) => x.label), ["I", "P", "Kunden"]);
});

test("Mail-HTML wird entschärft", () => {
  const h = wrapMailHtml('<p onclick="x()">Hi</p><script>alert(1)</script><a href="javascript:evil()">l</a><img src="https://t.example/p.gif"><iframe src="x"></iframe>', false);
  assert.ok(!/<script|onclick|javascript:|<iframe/i.test(h));
  assert.match(h, /img-src data:;/);
  assert.match(wrapMailHtml('<meta charset="utf-8"><link rel="x"><p>bleibt</p>', false), /bleibt/);
  assert.match(wrapMailHtml("<b>x</b>", true), /img-src data: https: http:/);
  assert.ok(hasRemoteContent('<img src="https://a/b.png">'));
  assert.ok(!hasRemoteContent('<img src="data:image/png;base64,xx">'));
});

test("Betreff und Dateinamen", () => {
  assert.equal(prefixSubject("Re: AW: Hallo", "reply"), "AW: Hallo");
  assert.equal(prefixSubject("Hallo", "forward"), "WG: Hallo");
  assert.equal(safeFilename("../a/b:c.txt"), "_a_b_c.txt");
});

test("Empfänger und Serienmail-Zeilen", () => {
  assert.deepEqual(im.parseRecipients("a@b.de, Max M <m@x.de>"), ["a@b.de", "Max M <m@x.de>"]);
  assert.throws(() => im.parseRecipients("kaputt"));
  const l = outbox.parseRecipientLines("a@b.de\nMax Mustermann <m@x.de>\nlena@f.de;Lena;Beispiel;Firma GmbH\nA@B.de");
  assert.equal(l.length, 3);
  assert.equal(l[1].vorname, "Max");
  assert.equal(outbox.fill("Hallo {{Vorname}} von {{ Firma }}!", l[2]), "Hallo Lena von Firma GmbH!");
  assert.throws(() => outbox.parseRecipientLines("ohne adresse"));
});

test("Postfach: Liste, Lesen, Flags, Verschieben, Senden, Planen", async () => {
  const box = new FakeBox();
  const u1 = box.add("INBOX", { from: "Anna <anna@firma.de>", subject: "Angebot", body: "Hallo https://x.de", html: '<p>Hallo <b>Welt</b></p><script>1</script>', attach: true });
  box.add("INBOX", { from: "Bob <bob@x.de>", subject: "Zweite", body: "text", seen: true });
  im.__setImapFactory(fakeFactory(box));
  const sent: { envelope: { to: string[] }; raw: Buffer }[] = [];
  __setTransportFactory(() => ({ sendMail: async (o: never) => { sent.push(o); return {}; }, verify: async () => true }) as never);
  const a = loadAccounts()[0];

  const folders = await im.listFolders(a);
  assert.deepEqual(folders.slice(0, 3).map((f) => f.role), ["inbox", "drafts", "sent"]);
  assert.equal(folders[0].unseen, 1);

  const l = await im.listMessages(a, { folder: "INBOX" });
  assert.equal(l.total, 2);
  assert.equal(l.items[0].subject, "Zweite");
  assert.equal(l.items.find((i) => i.uid === u1)!.attachments, true);
  assert.equal((await im.listMessages(a, { folder: "INBOX", unread: true })).items.length, 1);
  assert.equal((await im.listMessages(a, { folder: "INBOX", q: "angebot" })).items.length, 1);

  const m = await im.getMessage(a, "INBOX", u1);
  assert.equal(m.from.address, "anna@firma.de");
  assert.equal(m.attachments[0].filename, "hallo.txt");
  assert.ok(box.folders.get("INBOX")!.msgs[0].flags.has("\\Seen"), "Lesen markiert als gelesen");
  assert.equal((await im.getAttachment(a, "INBOX", u1, 0)).content.toString().trim(), "INHALT");

  await im.setFlags(a, "INBOX", [u1], ["\\Flagged"], []);
  assert.ok(box.folders.get("INBOX")!.msgs[0].flags.has("\\Flagged"));
  await assert.rejects(im.setFlags(a, "INBOX", [u1], ["\\Deleted"], []));

  assert.equal(await im.moveMessages(a, "INBOX", [u1], "junk"), "Spam");
  assert.equal(box.folders.get("Junk")!.msgs.length, 1);
  assert.equal(await im.moveMessages(a, "Junk", [u1], "trash"), "Papierkorb");
  assert.equal(await im.moveMessages(a, "Trash", [u1], "trash"), "gelöscht");
  assert.equal(box.folders.get("Trash")!.msgs.length, 0);

  // Senden mit Rückgängig-Frist
  const mail = { to: ["x@y.de"], bcc: ["geheim@y.de"], subject: "Hi 😊", text: "Text" };
  const id = outbox.enqueue(a.user, mail, await im.buildRaw(a, mail), Date.now() + 60_000);
  assert.equal(await outbox.processDue(), 0, "noch nicht fällig");
  // Zeit ändern: später ist nicht fällig, in der Vergangenheit geht frühestens in 2 Sekunden raus
  assert.equal(outbox.reschedule(id, Date.now() + 3_600_000), true);
  assert.ok((db.prepare("SELECT send_at FROM mail_outbox WHERE id = ?").get(id) as { send_at: number }).send_at > Date.now() + 3_000_000);
  assert.equal(outbox.reschedule(id, 1), true);
  assert.ok((db.prepare("SELECT send_at FROM mail_outbox WHERE id = ?").get(id) as { send_at: number }).send_at >= Date.now() + 1000, "nie sofort");
  assert.throws(() => outbox.reschedule(id, NaN), /nicht gültig/);
  assert.equal(outbox.cancel(id), 1);
  assert.equal(outbox.reschedule(id, Date.now() + 5000), false, "abgebrochene Mail lässt sich nicht mehr ändern");
  const id2 = outbox.enqueue(a.user, mail, await im.buildRaw(a, mail), Date.now() - 1);
  assert.equal(await outbox.processDue(), 1);
  assert.deepEqual(sent[0].envelope.to, ["x@y.de", "geheim@y.de"]);
  assert.ok(!/geheim@y\.de/.test(sent[0].raw.toString()), "Bcc nicht im Kopf");
  assert.equal(box.appended.at(-1)!.folder, "Sent");
  assert.equal(outbox.cancel(id2), 0, "Gesendetes lässt sich nicht abbrechen");

  // Serienmail: einzeln, mit Abstand und Platzhaltern
  const r = await outbox.enqueueBulk(a, { to: [], subject: "Hallo {{Vorname}}", text: "Hi {{Vorname}}" }, outbox.parseRecipientLines("a@b.de;Anna\nc@d.de;Carl"), Date.now() - 1, 3);
  assert.equal(r.queued, 2);
  const rows = db.prepare("SELECT send_at FROM mail_outbox WHERE batch = ? ORDER BY id").all(r.batch) as { send_at: number }[];
  assert.equal(rows[1].send_at - rows[0].send_at, 3000);
  assert.equal(outbox.cancel(0 + (db.prepare("SELECT id FROM mail_outbox WHERE batch=? LIMIT 1").get(r.batch) as { id: number }).id, true), 2);
  im.__setImapFactory(null);
  __setTransportFactory(null);
});

test("Doppelte Ordner-Rollen und Unterordner-Reihenfolge", () => {
  const f = (path: string, role: "inbox" | "trash" | "other", total = 0) => ({ path, label: path, role, total });
  const d = dedupeRoles([f("INBOX", "inbox", 5), f("Gelöscht", "trash", 0), f("Trash", "trash", 2800)]);
  assert.equal(d.find((x) => x.path === "Trash")!.role, "trash");
  assert.equal(d.find((x) => x.path === "Gelöscht")!.role, "other");
  const s = sortFolders([f("Aufträge/Artur", "other"), f("Papierkorb", "trash"), f("Aufträge", "other"), f("INBOX", "inbox"), f("Archives/2024", "other")]);
  assert.deepEqual(s.map((x) => x.path), ["INBOX", "Papierkorb", "Archives/2024", "Aufträge", "Aufträge/Artur"]);
  const t = sortFolders([f("Aufträge", "other"), f("INBOX/Def", "other"), f("Papierkorb", "trash"), f("INBOX", "inbox")]);
  assert.deepEqual(t.map((x) => x.path), ["INBOX", "INBOX/Def", "Papierkorb", "Aufträge"]);
});

test("Geplante Mail bekommt das Sendedatum", () => {
  const raw = Buffer.from("From: a@b.de\r\nDate: Mon, 1 Jan 2024 10:00:00 +0000\r\nSubject: x\r\n\r\nDate: bleibt im Text\r\n");
  const out = outbox.withNowDate(raw, new Date("2026-11-30T08:00:00Z")).toString();
  assert.match(out, /^From: a@b\.de\r\nDate: Mon, 30 Nov 2026 08:00:00 \+0000\r\nSubject: x\r\n\r\nDate: bleibt im Text/);
});
