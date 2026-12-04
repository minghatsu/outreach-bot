// Mailprogramm-Schnittstelle (mailRouter) ohne echtes Postfach: simulierte IMAP-Box, nichts wird gesendet.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import express from "express";
import { readFileSync } from "node:fs";
import path from "node:path";
import { mailRouter } from "./mailclient/routes.ts";
import * as im from "./mailclient/imap.ts";
import { FakeBox, fakeFactory } from "./mailclient/fake-imap.ts";
import { __setTransportFactory } from "./email.ts";
import { db } from "./db.ts";
import { addRule } from "./blocklist/store.ts";

process.env.MAIL_USER = "me@example.com";
process.env.MAIL_PASSWORD = "x";

const box = new FakeBox();
const uid1 = box.add("INBOX", { from: "Anna <anna@firma.de>", to: "me@example.com", subject: "Angebot", body: "Hallo Welt", html: '<p>Hallo <b>Welt</b></p><script>1</script><img src="https://t.example/p.gif">', attach: true });
const uid2 = box.add("INBOX", { from: "Bob <bob@x.de>", to: "me@example.com, carl@x.de", subject: "Re: Zweite", body: "text", seen: true });
im.__setImapFactory(fakeFactory(box));
const gesendet: unknown[] = [];
__setTransportFactory(() => ({ sendMail: async (o: unknown) => { gesendet.push(o); return {}; }, verify: async () => true }) as never);

const app = express();
app.use(express.json());
app.use((req, res, next) => { res.locals.remote = req.headers["x-remote"] === "1"; next(); });
app.use(mailRouter);
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(() => { server.close(); im.__setImapFactory(null); __setTransportFactory(null); });

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const r = await fetch(base + path, { method, headers: body !== undefined && !(body instanceof Uint8Array) ? { "content-type": "application/json", ...headers } : headers, body: body === undefined ? undefined : body instanceof Uint8Array ? (body as unknown as BodyInit) : JSON.stringify(body) });
  const text = await r.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* kein JSON */ }
  return { status: r.status, json, text, headers: r.headers };
}
const q = (o: Record<string, string>) => "?" + new URLSearchParams({ account: "me@example.com", ...o });

test("Postfächer, Ordner und Mailliste", async () => {
  const a = await call("GET", "/api/mail/accounts");
  assert.equal(a.json.accounts[0].user, "me@example.com");
  assert.ok(!a.text.includes("pass"), "Passwörter nie in der Antwort");
  const f = await call("GET", "/api/mail/folders" + q({}));
  assert.equal(f.json.folders[0].role, "inbox");
  assert.equal(f.json.folders[0].unseen, 0, "Posteingang-Zahl = Inbox-Zahl (ungelesene Newsletter ohne Kontakt zählen nicht)");
  const l = await call("GET", "/api/mail/messages" + q({ folder: "INBOX", q: "angebot" }));
  assert.equal(l.json.items.length, 1);
  assert.equal((await call("GET", "/api/mail/messages" + q({ folder: "INBOX", unread: "1" }))).json.items.length, 1);
  assert.equal((await call("GET", "/api/mail/messages" + q({ folder: "INBOX", page: "x", pageSize: "1" }))).json.items.length, 1);
});

test("Fehler sind kurze deutsche Sätze ohne Technik", async () => {
  const unbekannt = await call("GET", "/api/mail/folders?account=gibt@es.nicht");
  assert.equal(unbekannt.status, 400);
  assert.match(unbekannt.json.error, /Postfach gibt es nicht mehr/);
  const keinOrdner = await call("GET", "/api/mail/messages" + q({}));
  assert.match(keinOrdner.json.error, /Ordner/);
  const steuerzeichen = await call("GET", "/api/mail/messages" + q({ folder: "A\u0001B" }));
  assert.match(steuerzeichen.json.error, /Ordner/);
  const langerOrdner = await call("GET", "/api/mail/messages" + q({ folder: "x".repeat(201) }));
  assert.equal(langerOrdner.status, 400);
  const keineUid = await call("GET", "/api/mail/message" + q({ folder: "INBOX", uid: "0" }));
  assert.match(keineUid.json.error, /Mail gibt es nicht mehr/);
  const kommazahl = await call("GET", "/api/mail/message" + q({ folder: "INBOX", uid: "1.5" }));
  assert.equal(kommazahl.status, 400);
});

test("Mail lesen: Inhalt entschärft, Fremdbilder gemeldet, Anhang als Download", async () => {
  const m = await call("GET", "/api/mail/message" + q({ folder: "INBOX", uid: String(uid1) }));
  assert.equal(m.json.hasHtml, true);
  assert.equal(m.json.hasRemote, true);
  assert.ok(!/<script/i.test(m.json.srcdoc));
  assert.ok(!("html" in m.json), "Roh-HTML wird nicht doppelt mitgeschickt");
  assert.match(m.json.srcdoc, /img-src data:;/);
  const mitBild = await call("GET", "/api/mail/message" + q({ folder: "INBOX", uid: String(uid1), images: "1" }));
  assert.match(mitBild.json.srcdoc, /img-src data: https: http:/);
  const nurText = await call("GET", "/api/mail/message" + q({ folder: "INBOX", uid: String(uid2) }));
  assert.equal(nurText.json.hasHtml, false);
  assert.match(nurText.json.srcdoc, /text/);

  const at = await call("GET", "/api/mail/attachment" + q({ folder: "INBOX", uid: String(uid1), idx: "0" }));
  assert.equal(at.status, 200);
  assert.equal(at.headers.get("content-type"), "application/octet-stream");
  assert.equal(at.headers.get("x-content-type-options"), "nosniff");
  assert.match(at.headers.get("content-disposition") ?? "", /attachment; filename="hallo\.txt"/);
  assert.match(at.text, /INHALT/);
  const kaputt = await call("GET", "/api/mail/attachment" + q({ folder: "INBOX", uid: "0", idx: "0" }));
  assert.equal(kaputt.status, 400);
});

test("Markieren, Verschieben, Ordner anlegen und leeren", async () => {
  assert.match((await call("POST", "/api/mail/flags", { account: "me@example.com", folder: "INBOX", uids: [] })).json.error, /keine Mail ausgewählt/);
  assert.match((await call("POST", "/api/mail/flags", { account: "me@example.com", folder: "INBOX", uids: Array.from({ length: 501 }, (_, i) => i + 1) })).json.error, /keine Mail ausgewählt/);
  assert.equal((await call("POST", "/api/mail/flags", { account: "me@example.com", folder: "INBOX", uids: [uid1], add: ["\\Flagged"] })).status, 200);
  assert.ok(box.folders.get("INBOX")!.msgs.find((m) => m.uid === uid1)!.flags.has("\\Flagged"));
  assert.equal((await call("POST", "/api/mail/flags", { account: "me@example.com", folder: "INBOX", uids: [uid1], add: ["\\Deleted"] })).status, 400);

  const mv = await call("POST", "/api/mail/move", { account: "me@example.com", folder: "INBOX", uids: [uid2], to: "junk" });
  assert.equal(mv.json.result, "Spam");
  assert.equal((await call("POST", "/api/mail/folder", { account: "me@example.com", name: "Kunden" })).status, 200);
  assert.ok(box.folders.has("Kunden"));
  assert.equal((await call("POST", "/api/mail/empty", { account: "me@example.com", folder: "Junk" })).status, 200);
  assert.equal(box.folders.get("Junk")!.msgs.length, 0);
});

test("Antworten, Allen antworten, Weiterleiten, neue Mail", async () => {
  const neu = await call("GET", "/api/mail/compose-init" + q({ mode: "new", to: "a@b.de", subject: "S".repeat(400), body: "B" }));
  assert.equal(neu.json.to, "a@b.de");
  assert.equal(neu.json.subject.length, 300);

  const uid = box.add("INBOX", { from: "Dora <dora@x.de>", to: "me@example.com, Eva <eva@x.de>, dora@x.de", subject: "Frage", body: "Zeile eins" });
  const re = await call("GET", "/api/mail/compose-init" + q({ mode: "reply", folder: "INBOX", uid: String(uid) }));
  assert.match(re.json.to, /dora@x\.de/);
  assert.equal(re.json.cc, "");
  assert.match(re.json.subject, /^(Re|AW): Frage/);
  assert.equal(re.json.replyTo.uid, uid);
  assert.equal(re.json.references.at(-1), `<m${uid}@x>`);
  const all = await call("GET", "/api/mail/compose-init" + q({ mode: "replyall", folder: "INBOX", uid: String(uid) }));
  assert.match(all.json.cc, /eva@x\.de/);
  assert.ok(!/me@example\.com|dora@x\.de/.test(all.json.cc), "eigene und doppelte Adressen fallen weg: " + all.json.cc);
  const fw = await call("GET", "/api/mail/compose-init" + q({ mode: "forward", folder: "INBOX", uid: String(uid) }));
  assert.equal(fw.json.to, "");
  assert.match(fw.json.subject, /^WG: Frage/);
  assert.equal(fw.json.forwardOf.uid, uid);
});

test("Senden: Anhang hochladen, Sperrliste, Planung, Rückgängig, Serienmail", async () => {
  // Anhang
  assert.match((await call("POST", "/api/mail/upload?name=a.txt", new Uint8Array(0), { "content-type": "application/octet-stream" })).json.error, /leer/);
  const up = await call("POST", "/api/mail/upload?name=" + encodeURIComponent("../a b.txt"), new TextEncoder().encode("DATEI"), { "content-type": "application/octet-stream" });
  assert.equal(up.json.size, 5);
  assert.ok(!/[\\/]/.test(up.json.name), "Dateiname ohne Pfad: " + up.json.name);

  // geplante Mail mit Anhang landet in der Warteschlange, nichts wird sofort gesendet
  const spaeter = new Date(Date.now() + 3600_000).toISOString();
  const s = await call("POST", "/api/mail/send", { account: "me@example.com", to: "x@y.de", subject: "Hi\r\nBcc: boese@x.de", text: "Text", sendAt: spaeter, uploads: [up.json.id, "unbekannt"], receipt: true });
  assert.equal(s.json.ok, true, s.text);
  const row = db.prepare("SELECT * FROM mail_outbox WHERE id = ?").get(s.json.id) as { send_at: number };
  assert.ok(row.send_at > Date.now() + 3_000_000);
  assert.equal(gesendet.length, 0, "nichts wurde gesendet");
  assert.ok(!/^Bcc:/mi.test(readFileSync(path.join(process.env.DATA_DIR!, "mail-outbox", `${s.json.id}.eml`), "latin1")), "Zeilenumbruch im Betreff schleust keinen Kopf ein");

  // Warteschlange: ändern, sofort, abbrechen
  assert.ok((await call("GET", "/api/mail/outbox")).json.items.some((i: { id: number }) => i.id === s.json.id));
  assert.match((await call("POST", `/api/mail/outbox/${s.json.id}/reschedule`, { sendAt: "kein Datum" })).json.error, /nicht gültig/);
  assert.equal((await call("POST", `/api/mail/outbox/${s.json.id}/reschedule`, { sendAt: new Date(Date.now() + 7200_000).toISOString() })).json.ok, true);
  assert.equal((await call("POST", `/api/mail/outbox/${s.json.id}/cancel`, {})).json.canceled, 1);
  assert.match((await call("POST", `/api/mail/outbox/${s.json.id}/reschedule`, { sendAt: spaeter })).json.error, /nicht mehr ändern/);

  // ungültige Zeiten
  assert.match((await call("POST", "/api/mail/send", { account: "me@example.com", to: "x@y.de", subject: "S", text: "T", sendAt: "gestern" })).json.error, /Uhrzeit/);
  assert.match((await call("POST", "/api/mail/send", { account: "me@example.com", to: "x@y.de", subject: "S", text: "T", sendAt: new Date(Date.now() + 400 * 86400_000).toISOString() })).json.error, /zu weit/);
  assert.equal((await call("POST", "/api/mail/send", { account: "me@example.com", to: "kaputt", subject: "S", text: "T" })).status, 400);

  // Rückgängig-Frist wird begrenzt (höchstens 120 s)
  const lang = await call("POST", "/api/mail/send", { account: "me@example.com", to: "x@y.de", subject: "S", text: "T", delaySec: 99999 });
  assert.ok(lang.json.sendAt <= Date.now() + 121_000 && lang.json.sendAt >= Date.now() + 119_000);
  const kurz = await call("POST", "/api/mail/send", { account: "me@example.com", to: "x@y.de", subject: "S", text: "T", delaySec: 0 });
  assert.ok(kurz.json.sendAt <= Date.now() + 1000, "ohne Rückgängig-Frist geht die Mail sofort in die Warteschlange");
  await call("POST", `/api/mail/outbox/${lang.json.id}/cancel`, {});
  await call("POST", `/api/mail/outbox/${kurz.json.id}/cancel`, {});

  // Sperrliste gilt auch hier, auch für Cc
  assert.equal(addRule("domain", "gesperrt.example"), "added");
  const g = await call("POST", "/api/mail/send", { account: "me@example.com", to: "x@y.de", cc: "Nina <nina@gesperrt.example>", subject: "S", text: "T" });
  assert.equal(g.status, 400);
  assert.match(g.json.error, /nina@gesperrt\.example steht auf der Sperrliste/);

  // Serienmail
  assert.match((await call("POST", "/api/mail/bulk", { account: "me@example.com", subject: "S", text: "T", recipients: "" })).json.error, /Empfänger/);
  const b = await call("POST", "/api/mail/bulk", { account: "me@example.com", subject: "Hallo {{Vorname}}", text: "Hi {{Vorname}}", recipients: "a@b.de;Anna\nc@d.de;Carl", intervalSec: 4, delaySec: 30 });
  assert.equal(b.json.queued, 2, b.text);
  assert.equal((await call("POST", `/api/mail/outbox/${(db.prepare("SELECT id FROM mail_outbox WHERE batch = ? LIMIT 1").get(b.json.batch) as { id: number }).id}/cancel`, { batch: true })).json.canceled, 2);
  assert.equal(gesendet.length, 0);
});

test("Entwurf, Signaturen und Vorlagen", async () => {
  const d = await call("POST", "/api/mail/draft", { account: "me@example.com", to: "x@y.de", subject: "Entwurf", text: "Noch nicht fertig" });
  assert.equal(d.json.ok, true, d.text);
  assert.equal(box.appended.at(-1)!.folder, "Drafts");

  await call("POST", "/api/mail/prefs", { signatures: { "me@example.com": "Gruß, Sascha" }, templates: [{ name: "Danke", subject: "Danke", text: "Vielen Dank" }, { name: "danke", text: "doppelt" }, { name: "", text: "x" }] });
  const p = await call("GET", "/api/mail/prefs");
  assert.equal(p.json.signatures["me@example.com"], "Gruß, Sascha");
  assert.deepEqual(p.json.templates.map((t: { name: string }) => t.name), ["Danke"]);
  const lang = await call("POST", "/api/mail/prefs", { signatures: { x: "y".repeat(5000) } });
  assert.equal(lang.status, 200);
  assert.equal((await call("GET", "/api/mail/prefs")).json.signatures.x.length, 4000);
});

test("Links öffnen: nur gültige Web-Adressen und nie über den Handy-Zugang", async () => {
  assert.match((await call("POST", "/open-link", { url: "kein link" })).json.error, /lässt sich nicht öffnen/);
  assert.equal((await call("POST", "/open-link", { url: "file:///etc/passwd" })).status, 404);
  assert.equal((await call("POST", "/open-link", { url: "javascript:alert(1)" })).status, 404);
  assert.equal((await call("POST", "/open-link", { url: "https://example.org/" }, { "x-remote": "1" })).status, 404);
});
