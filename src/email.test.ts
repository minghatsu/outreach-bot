process.env.DATA_DIR = ".test-data/email-" + process.pid;
process.env.MAIL_USER = "sascha@example.de";
process.env.MAIL_PASSWORD = "x";
process.env.MAIL_FROM_NAME = "Sascha";
process.env.MAIL_USER_2 = "info@example.de";
process.env.MAIL_PASSWORD_2 = "y";
process.env.EMAIL_DAILY_LIMIT_PER_ACCOUNT = "2";
process.env.SENDER_COMPANY = "Muster GmbH";
process.env.SENDER_ADDRESS = "Musterstraße 1, 12345 Musterstadt";

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import type { InboundMail } from "./email/inbound.ts";

// Erst nach dem Setzen von DATA_DIR laden (statische Imports liefen sonst vorher und nutzten data/outreach.db)
const { classify, stripQuoted, parseBounce, isAutoReply } = await import("./email/inbound.ts");
const { threadHeaders, buildText, buildHtml, tokenFromSubject, unsubscribeToken, baseSubject, isValidEmail, textToHtml } = await import("./email/compose.ts");
const { pickAccount, loadAccounts } = await import("./email/accounts.ts");
const mail = await import("./email.ts");
const store = await import("./email/store.ts");
const { DATA_DIR } = await import("./db.ts");
assert.match(DATA_DIR, /\.test-data/);

after(() => rmSync(process.env.DATA_DIR!, { recursive: true, force: true }));

const ctx = {
  ownAddresses: ["sascha@example.de"],
  recipientOfMessageId: (id: string) => (id === "<abc@example.de>" ? "anna@firma.de" : null),
  recipientOfToken: (t: string) => (t === "0123456789ab" ? "anna@firma.de" : null),
  wasSentTo: (e: string) => e === "anna@firma.de",
};
const base: InboundMail = {
  from: "anna@firma.de", subject: "Re: Kurze Frage", text: "", headers: {}, inReplyTo: null, references: [], raw: "", contentType: "text/plain",
};

test("Zitierter Footer zählt nicht als Abmeldung", () => {
  const text = "Klingt spannend, lass uns telefonieren.\n\nAm 28.11.2026 um 10:00 schrieb Sascha:\n> Hallo Anna\n> Keine weiteren E-Mails gewünscht? Antworten Sie einfach mit „Abmelden“";
  const c = classify({ ...base, text }, ctx);
  assert.equal(c.kind, "reply");
  assert.equal(stripQuoted(text), "Klingt spannend, lass uns telefonieren.");
});

test("Abmeldung per Antwort und per Abmelde-Code", () => {
  assert.equal(classify({ ...base, text: "Bitte abmelden, danke." }, ctx).kind, "unsubscribe");
  assert.equal(classify({ ...base, text: "Bitte keine weiteren E-Mails." }, ctx).kind, "unsubscribe");
  const c = classify({ ...base, from: "weiterleitung@andere.de", subject: "Abmelden 0123456789ab" }, ctx);
  assert.equal(c.kind, "unsubscribe");
  assert.ok(c.emails.includes("anna@firma.de"));
});

test("Antwort von anderer Adresse wird über In-Reply-To zugeordnet", () => {
  const c = classify({ ...base, from: "a.muster@firma.de", text: "Gerne!", inReplyTo: "<abc@example.de>" }, ctx);
  assert.equal(c.kind, "reply");
  assert.deepEqual(c.emails.sort(), ["a.muster@firma.de", "anna@firma.de"]);
});

test("Abmeldung schlägt Abwesenheits-Header, Precedence: bulk ist keine Abwesenheit", () => {
  assert.equal(classify({ ...base, text: "Bitte abmelden", headers: { "auto-submitted": "auto-generated" } }, ctx).kind, "unsubscribe");
  assert.equal(classify({ ...base, text: "Danke, passt.", headers: { precedence: "bulk" } }, ctx).kind, "reply");
});

test("Abwesenheitsnotizen werden erkannt", () => {
  assert.ok(isAutoReply({ headers: { "auto-submitted": "auto-replied" }, subject: "Re: Kurze Frage" }));
  assert.ok(isAutoReply({ headers: {}, subject: "Abwesenheitsnotiz: Kurze Frage" }));
  assert.ok(isAutoReply({ headers: {}, subject: "Automatische Antwort: Kurze Frage" }));
  assert.ok(!isAutoReply({ headers: { "auto-submitted": "no" }, subject: "Re: Kurze Frage" }));
});

test("Bounces: dauerhaft vs. vorübergehend, Empfänger aus DSN", () => {
  const raw = "Content-Type: multipart/report; report-type=delivery-status\n\nFinal-Recipient: rfc822; anna@firma.de\nAction: failed\nStatus: 5.1.1\n";
  assert.deepEqual(parseBounce(raw), { recipients: ["anna@firma.de"], status: "5.1.1" });
  const hard = classify({ ...base, from: "mailer-daemon@ionos.de", subject: "Mail delivery failed", raw, contentType: "multipart/report; report-type=delivery-status" }, ctx);
  assert.equal(hard.kind, "bounce_hard");
  assert.deepEqual(hard.emails, ["anna@firma.de"]);
  const soft = classify({ ...base, from: "mailer-daemon@ionos.de", subject: "Delivery delayed", raw: raw.replace("5.1.1", "4.2.2") }, ctx);
  assert.equal(soft.kind, "bounce_soft");
  const forged = classify({ ...base, from: "mailer-daemon@angreifer.example", subject: "Mail delivery failed", raw: raw.replace("anna@firma.de", "fremd@kunde.de") }, ctx);
  assert.deepEqual(forged.emails, [], "gefälschter Bounce sperrt keine fremden Adressen");
  const okReport = classify({ ...base, from: "postmaster@firma.de", subject: "Delivery Status Notification (Relay)", raw: raw.replace("5.1.1", "2.0.0") }, ctx);
  assert.equal(okReport.kind, "info");
});

test("Verlauf: Re:-Betreff hängt sich an die letzte Mail", () => {
  const parent = { messageId: "<1@x>", rootSubject: "Kurze Frage zu ACME", references: [] };
  const t = threadHeaders("Re: Kurze Frage zu ACME", parent);
  assert.equal(t.subject, "Re: Kurze Frage zu ACME");
  assert.equal(t.inReplyTo, "<1@x>");
  assert.deepEqual(t.references, ["<1@x>"]);
  // ohne vorherige Mail kein vorgetäuschtes "Re:"
  assert.equal(threadHeaders("Re: Kurze Frage", null).subject, "Kurze Frage");
  assert.equal(threadHeaders("Neues Thema", parent).inReplyTo, undefined);
  assert.equal(baseSubject("AW: Re: Hallo"), "Hallo");
  // anderer Betreff (andere Kampagne) → neue Mail statt fremdem Verlauf
  const other = threadHeaders("Re: Neues Angebot", parent);
  assert.equal(other.subject, "Neues Angebot");
  assert.equal(other.inReplyTo, undefined);
});

test("Footer enthält Impressum und Abmeldelink, HTML ist escaped", () => {
  const f = { fromName: "Sascha", company: "Muster GmbH", address: "Musterstraße 1", signature: "" };
  const txt = buildText("Hallo <Anna>", f, "mailto:s@x.de?subject=Abmelden%20abc");
  assert.match(txt, /Muster GmbH · Musterstraße 1/);
  assert.match(txt, /mailto:s@x\.de/);
  const html = buildHtml("Hallo <Anna>\nhttps://example.com/a.", f, "mailto:s@x.de");
  assert.match(html, /Hallo &lt;Anna&gt;/);
  assert.match(html, /<a href="https:\/\/example.com\/a">/);
  assert.match(textToHtml("Termin: <https://cal.com/sascha>"), /&lt;<a href="https:\/\/cal.com\/sascha">https:\/\/cal.com\/sascha<\/a>&gt;/);
  assert.equal(tokenFromSubject("AW: Abmelden 0123456789AB"), "0123456789ab");
  assert.equal(unsubscribeToken("A@b.de", "s"), unsubscribeToken("a@b.de ", "s"));
  assert.ok(isValidEmail("a.b@firma.de") && !isValidEmail("kein@") && !isValidEmail("a b@x.de"));
});

test("Postfach-Auswahl: gleichmäßig verteilen, Folge-Mail beim selben Postfach", () => {
  const accs = loadAccounts();
  assert.equal(accs.length, 2);
  const counts: Record<string, number> = { "sascha@example.de": 1, "info@example.de": 0 };
  assert.equal(pickAccount(accs, (u) => counts[u]!)?.user, "info@example.de");
  assert.equal(pickAccount(accs, (u) => counts[u]!, "sascha@example.de")?.user, "sascha@example.de");
  counts["sascha@example.de"] = 2;
  assert.equal(pickAccount(accs, (u) => counts[u]!, "sascha@example.de"), null);
});

test("sendEmail: Versand, Verlauf, Sperrliste, Limits und Fehlerarten", async () => {
  const sent: Array<Record<string, unknown>> = [];
  mail.__setTransportFactory(() => ({
    sendMail: async (m: Record<string, unknown>) => { sent.push(m); return {} as never; },
    verify: async () => true,
  }) as never);

  assert.equal((await mail.sendEmail("anna@firma.de", "Kurze Frage", "Hallo Anna")).kind, "done");
  const r2 = await mail.sendEmail("anna@firma.de", "Re: Kurze Frage", "Nachfass");
  assert.equal(r2.kind, "done");
  assert.equal(sent[1]!.from, sent[0]!.from, "Folge-Mail vom selben Postfach");
  assert.equal(sent[1]!.inReplyTo, sent[0]!.messageId);
  assert.equal(sent[1]!.subject, "Re: Kurze Frage");
  assert.match(String((sent[0]!.headers as Record<string, string>)["List-Unsubscribe"]), /^<mailto:.+subject=Abmelden%20[0-9a-f]{12}>$/);
  assert.equal(store.recipientOfMessageId(String(sent[0]!.messageId)), "anna@firma.de");

  // zweites Postfach übernimmt neue Empfänger
  assert.equal((await mail.sendEmail("ben@firma.de", "Hallo", "x")).kind, "done");
  assert.notEqual(sent[2]!.from, sent[0]!.from);

  // Folge-Mail an Anna: Postfach hat Limit (2) erreicht → später
  assert.equal((await mail.sendEmail("anna@firma.de", "Re: Kurze Frage", "x")).kind, "retry_later");

  store.suppress("carla@firma.de", "abgemeldet");
  assert.equal((await mail.sendEmail("carla@firma.de", "Hallo", "x")).kind, "skip");
  assert.equal((await mail.sendEmail("kaputt", "Hallo", "x")).kind, "skip");

  assert.equal(mail.smtpErrorResult({ code: "EAUTH", responseCode: 535, message: "auth failed" }, "x@y.de").kind, "pause");
  assert.equal(mail.smtpErrorResult({ responseCode: 550, message: "550 5.1.1 user unknown" }, "weg@firma.de").kind, "skip");
  assert.ok(mail.isUnsubscribed("weg@firma.de"));
  assert.equal(mail.smtpErrorResult({ responseCode: 421, message: "421 try later" }, "x@y.de").kind, "retry_later");
  assert.equal(mail.smtpErrorResult({ responseCode: 554, message: "554 5.7.1 rejected as spam" }, "x@y.de").kind, "pause");
  assert.equal(mail.smtpErrorResult({ responseCode: 553, message: "553 5.1.8 sender address rejected" }, "ok@firma.de").kind, "pause");
  assert.ok(!mail.isUnsubscribed("ok@firma.de"), "Absenderfehler sperrt keinen Empfänger");
  // Netzwerkfehler: zweimal später erneut, beim dritten Mal pausieren; Erfolg setzt den Zähler zurück
  mail.__setTransportFactory(() => ({
    sendMail: async () => { throw Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" }); },
    verify: async () => true,
  }) as never);
  const kinds = [];
  for (const to of ["e1@firma.de", "e2@firma.de", "e3@firma.de"]) kinds.push((await mail.sendEmail(to, "Hallo", "x")).kind);
  assert.deepEqual(kinds, ["retry_later", "retry_later", "pause"]);
  assert.equal(mail.withFailureLimit("z@x.de", { kind: "done" }).kind, "done");
  mail.__setTransportFactory(null);
});

test("processInbound: Bounce sperrt, doppelte Mails werden ignoriert", async () => {
  const src = Buffer.from(
    "From: MAILER-DAEMON@ionos.de\r\nTo: sascha@example.de\r\nSubject: Mail delivery failed\r\nMessage-ID: <b1@ionos>\r\n" +
      "Content-Type: multipart/report; report-type=delivery-status; boundary=XX\r\n\r\n--XX\r\nContent-Type: message/delivery-status\r\n\r\n" +
      "Final-Recipient: rfc822; anna@firma.de\r\nStatus: 5.1.1\r\n\r\n--XX--\r\n",
  );
  const r = await mail.processInbound("<b1@ionos>", "sascha@example.de", src, ["sascha@example.de"]);
  assert.equal(r?.kind, "bounce_hard");
  assert.ok(mail.isUnsubscribed("anna@firma.de"));
  assert.equal(await mail.processInbound("<b1@ionos>", "sascha@example.de", src, ["sascha@example.de"]), null);

  const reply = Buffer.from(
    "From: Ben <ben@firma.de>\r\nTo: info@example.de\r\nSubject: Re: Hallo\r\nMessage-ID: <r1@firma>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nGerne, ruf mich an.\r\n",
  );
  const rr = await mail.processInbound("<r1@firma>", "info@example.de", reply, ["sascha@example.de", "info@example.de"]);
  assert.deepEqual(rr, { kind: "reply", emails: ["ben@firma.de"] });
  assert.ok(!mail.isUnsubscribed("ben@firma.de"));

  const broken = await mail.processInbound("<x1@kaputt>", "sascha@example.de", null as unknown as Buffer, []);
  assert.equal(broken?.kind, "error");
  assert.equal(await mail.processInbound("<x1@kaputt>", "sascha@example.de", Buffer.from(""), []), null);
});

test("Postfächer aus .env und aus den Einstellungen werden zusammengeführt, jede Adresse einmal", () => {
  const env = { MAIL_USER: "a@firma.de", MAIL_PASSWORD: "x" };
  const stored = [
    { user: "B@gmail.com", pass: "app", provider: "gmail", fromName: "Sascha", dailyLimit: 25 },
    { user: "a@firma.de", pass: "doppelt", provider: "ionos", fromName: "", dailyLimit: 40 },
    { user: "c@x.de", pass: "", provider: "ionos", fromName: "", dailyLimit: 40 },
    { user: "d@meine-firma.de", pass: "pw", provider: "custom", fromName: "", dailyLimit: 0, smtpHost: "smtp.x.de", imapHost: "imap.x.de" },
  ];
  const a = loadAccounts(env, stored);
  assert.deepEqual(a.map((x) => x.user), ["a@firma.de", "b@gmail.com", "d@meine-firma.de"]);
  assert.equal(a[0].pass, "x", ".env hat Vorrang");
  assert.equal(a[1].smtpHost, "smtp.gmail.com");
  assert.equal(a[1].dailyLimit, 25);
  assert.equal(a[2].imapHost, "imap.x.de");
  assert.equal(a[2].dailyLimit, 40, "ohne eigenes Limit gilt das Standardlimit");
  assert.equal(loadAccounts({}, stored.slice(0, 1)).length, 1, "auch ohne .env-Postfach");
});

test("Anbieter wird an der Adresse erkannt, unbekannte Domains gelten als IONOS", async () => {
  const { guessProvider } = await import("./email/providers.ts");
  assert.equal(guessProvider("x@gmail.com").id, "gmail");
  assert.equal(guessProvider("x@web.de").id, "webde");
  assert.equal(guessProvider("x@meine-firma.de").id, "ionos");
  assert.equal(guessProvider("kaputt").id, "ionos");
});
