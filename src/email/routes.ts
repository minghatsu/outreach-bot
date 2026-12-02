/** API für die E-Mail-Seite (public/email.html). */
import express from "express";
import { db } from "../db.ts";
import { checkEmailReplies } from "../engine.ts";
import { render } from "../templates.ts";
import * as mail from "../email.ts";
import { loadAccounts, saveStoredAccounts, storedAccounts, type MailAccount, type StoredAccount } from "./accounts.ts";
import { PROVIDERS, guessProvider, providerById } from "./providers.ts";
import { buildHtml, buildText, footerInfoFromEnv, isValidEmail, threadHeaders, unsubscribeMailto } from "./compose.ts";
import * as store from "./store.ts";
import { klartext } from "../texte.ts";

export const emailRouter = express.Router();

const wrap =
  (fn: (req: express.Request) => unknown) =>
  async (req: express.Request, res: express.Response) => {
    try {
      res.json((await fn(req)) ?? { ok: true });
    } catch (e) {
      res.status(400).json({ error: klartext(e) });
    }
  };

emailRouter.get("/api/email/overview", wrap(() => {
  const accounts = loadAccounts().map((a) => ({
    user: a.user,
    fromName: a.fromName,
    dailyLimit: a.dailyLimit,
    sentToday: store.sentTodayBy(a.user),
  }));
  return {
    accounts,
    footer: footerInfoFromEnv(""),
    settings: {
      html: (process.env.EMAIL_HTML ?? "true").toLowerCase() !== "false",
      folders: process.env.EMAIL_IMAP_FOLDERS ?? "INBOX",
      stopOnAutoReply: (process.env.EMAIL_STOP_ON_AUTOREPLY ?? "false").toLowerCase() === "true",
    },
    totals: db.prepare(
      `SELECT
         (SELECT COUNT(*) FROM email_messages WHERE at >= datetime('now', '-1 day')) AS sent24h,
         (SELECT COUNT(*) FROM email_messages WHERE at >= datetime('now', '-7 days')) AS sent7d,
         (SELECT COUNT(*) FROM email_inbound WHERE kind = 'reply' AND at >= datetime('now', '-7 days')) AS replies7d,
         (SELECT COUNT(*) FROM email_inbound WHERE kind LIKE 'bounce%' AND at >= datetime('now', '-7 days')) AS bounces7d,
         (SELECT COUNT(*) FROM unsubscribes) AS suppressed`,
    ).get(),
    sent: db.prepare(
      `SELECT m.at, m.account, m.to_email, m.subject, c.first_name, c.last_name
       FROM email_messages m LEFT JOIN contacts c ON lower(c.email) = m.to_email
       ORDER BY m.id DESC LIMIT 100`,
    ).all(),
    inbound: db.prepare(
      `SELECT at, account, from_email, kind, subject, detail FROM email_inbound
       WHERE kind <> 'own' ORDER BY at DESC LIMIT 100`,
    ).all(),
  };
}));

emailRouter.get("/api/email/suppression", wrap(() =>
  db.prepare(
    `SELECT u.email, u.at, COALESCE(r.reason, 'abgemeldet') AS reason
     FROM unsubscribes u LEFT JOIN email_suppression_reasons r ON r.email = u.email
     ORDER BY u.at DESC LIMIT 5000`,
  ).all()));

emailRouter.post("/api/email/suppression", wrap((req) => {
  const list = String(req.body?.emails ?? "")
    .split(/[\s,;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(isValidEmail);
  for (const e of list) store.suppress(e, String(req.body?.reason || "manuell"));
  // laufende Sequenzen dieser Adressen sofort stoppen
  for (const e of list) {
    db.prepare(
      `UPDATE enrollments SET state = 'unsubscribed', last_error = 'Sperrliste'
       WHERE state = 'active' AND contact_id IN (SELECT id FROM contacts WHERE lower(email) = ?)`,
    ).run(e);
  }
  return { added: list.length };
}));

emailRouter.delete("/api/email/suppression/:email", wrap((req) => {
  store.unsuppress(String(req.params.email));
}));

emailRouter.post("/api/email/test-all", wrap(async () => {
  const out: Record<string, string> = {};
  try { await mail.verifySmtp(); out.smtp = "ok"; } catch (e) { out.smtp = (e as Error).message; }
  try { await mail.verifyImap(); out.imap = "ok"; } catch (e) { out.imap = (e as Error).message; }
  return out;
}));

emailRouter.post("/api/email/check-now", wrap(async () => ({ stopped: await checkEmailReplies() })));

/** Vorschau einer Mail so, wie sie beim Empfänger ankommt. */
emailRouter.post("/api/email/preview", wrap((req) => {
  const { subject = "", text = "", contactId } = req.body ?? {};
  const c = (contactId
    ? db.prepare("SELECT * FROM contacts WHERE id = ?").get(Number(contactId))
    : db.prepare("SELECT * FROM contacts WHERE email IS NOT NULL ORDER BY id LIMIT 1").get()) as
    | { id: number; first_name: string; last_name: string; company: string; position: string; linkedin_url: string | null; email: string | null }
    | undefined;
  const contact = c ?? { id: 0, first_name: "Anna", last_name: "Muster", company: "Muster GmbH", position: "Geschäftsführerin", linkedin_url: null, email: "anna@example.com" };
  const to = (contact.email ?? "anna@example.com").toLowerCase();
  const body = render(String(text), contact);
  const sub = render(String(subject), contact);
  const accounts = loadAccounts();
  if (accounts.length === 0) {
    // Noch kein Postfach eingerichtet: Vorschau mit Platzhalter-Absender
    const mailto = unsubscribeMailto("du@deine-domain.de", store.tokenFor(to));
    const f = footerInfoFromEnv("");
    return { to, from: "du@deine-domain.de", subject: threadHeaders(sub, null).subject, inThread: false, text: buildText(body, f, mailto), html: buildHtml(body, f, mailto) };
  }
  const plan = mail.planSend(to, sub, body, accounts);
  if (!plan) return { to, error: "Alle Postfächer haben heute ihr Limit erreicht. Morgen geht es weiter." };
  return { to, from: plan.account.user, subject: plan.subject, inThread: !!plan.inReplyTo, text: plan.text, html: plan.html ?? "" };
}));

// ---- Postfächer in den Einstellungen verwalten ----
const mailMod = () => import("../email.ts");

emailRouter.get("/api/email/accounts", wrap(() => {
  const stored = new Set(storedAccounts().map((a) => a.user.toLowerCase()));
  return {
    providers: PROVIDERS.map(({ id, label, hint, domains, smtpHost, imapHost }) => ({ id, label, hint, domains, smtpHost, imapHost })),
    accounts: loadAccounts().map((a) => ({
      user: a.user, fromName: a.fromName, dailyLimit: a.dailyLimit, smtpHost: a.smtpHost, imapHost: a.imapHost,
      sentToday: store.sentTodayBy(a.user), editable: stored.has(a.user), source: stored.has(a.user) ? "settings" : "env",
    })),
  };
}));

function accountFromBody(b: Record<string, unknown>, old?: StoredAccount): StoredAccount {
  const typedUser = String(b.user ?? "").trim();
  const user = typedUser.toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user)) throw new Error("Die E-Mail-Adresse sieht nicht richtig aus. Bitte prüfe sie noch einmal.");
  // Beim Einfügen rutschen oft Leerzeichen, Zeilenumbrüche oder unsichtbare Zeichen am Rand mit hinein (Leerzeichen mitten im Passwort bleiben erhalten)
  const typed = typeof b.pass === "string" ? b.pass.replace(/^[\s\u200b-\u200d\u2060\ufeff]+|[\s\u200b-\u200d\u2060\ufeff]+$/g, "") : "";
  const pass = typed || old?.pass || "";
  if (!pass) throw new Error("Bitte trage das Passwort des Postfachs ein.");
  const provider = providerById(String(b.provider ?? ""))?.id ?? guessProvider(user).id;
  const limit = Math.round(Number(b.dailyLimit));
  const acc: StoredAccount = {
    user, login: typedUser, pass, provider,
    fromName: String(b.fromName ?? "").trim().slice(0, 100),
    dailyLimit: Number.isFinite(limit) && limit > 0 ? Math.min(limit, 500) : 40,
  };
  if (provider === "custom") {
    const port = (v: unknown, d: number) => (Number.isInteger(Number(v)) && Number(v) > 0 && Number(v) < 65536 ? Number(v) : d);
    acc.smtpHost = String(b.smtpHost ?? "").trim();
    acc.imapHost = String(b.imapHost ?? "").trim();
    if (!/^[a-z0-9.-]+$/i.test(acc.smtpHost) || !/^[a-z0-9.-]+$/i.test(acc.imapHost)) throw new Error("Bitte trage die Server für Senden und Empfangen ein. Du findest sie in der Hilfe deines Mail-Anbieters.");
    acc.smtpPort = port(b.smtpPort, 587);
    acc.imapPort = port(b.imapPort, 993);
  }
  return acc;
}

const toAccount = (s: StoredAccount): MailAccount => loadAccounts({}, [s])[0];

/** Prüft die Zugangsdaten, ohne zu speichern. */
emailRouter.post("/api/email/accounts/test", wrap(async (req) => {
  const user = String(req.body?.user ?? "").trim().toLowerCase();
  const old = storedAccounts().find((a) => a.user === user);
  const a = toAccount(accountFromBody(req.body ?? {}, old));
  if (!a) throw new Error("Bitte fülle alle Felder aus.");
  await (await mailMod()).testAccount(a);
  return { ok: true };
}));

/** Speichert (neu oder ändern) nur nach erfolgreicher Prüfung. */
emailRouter.post("/api/email/accounts", wrap(async (req) => {
  const list = storedAccounts();
  const user = String(req.body?.user ?? "").trim().toLowerCase();
  const old = list.find((a) => a.user === user);
  if (!old && loadAccounts().length >= 20) throw new Error("Es sind höchstens 20 Postfächer möglich. Bitte entferne ein altes.");
  if (!old && loadAccounts().some((a) => a.user === user)) throw new Error("Dieses Postfach ist schon eingerichtet.");
  const acc = accountFromBody(req.body ?? {}, old);
  const m = await mailMod();
  const ok = await m.testAccount(toAccount(acc));
  if (ok?.login) acc.login = ok.login;
  if (ok && acc.provider !== "custom") { acc.smtpHost = ok.smtpHost; acc.smtpPort = ok.smtpPort; }
  saveStoredAccounts([...list.filter((a) => a.user !== acc.user), acc]);
  m.resetTransports();
  return { ok: true };
}));

emailRouter.delete("/api/email/accounts", wrap(async (req) => {
  const user = String(req.body?.user ?? req.query.user ?? "").trim().toLowerCase();
  const list = storedAccounts();
  if (!list.some((a) => a.user === user)) throw new Error("Dieses Postfach lässt sich hier nicht löschen, weil es von der Einrichtung kommt. Bitte melde dich beim Support.");
  saveStoredAccounts(list.filter((a) => a.user !== user));
  (await mailMod()).resetTransports();
  return { ok: true };
}));
