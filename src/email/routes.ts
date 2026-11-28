/** API für die E-Mail-Seite (public/email.html). */
import express from "express";
import { db } from "../db.ts";
import { checkEmailReplies } from "../engine.ts";
import { render } from "../templates.ts";
import * as mail from "../email.ts";
import { loadAccounts } from "./accounts.ts";
import { buildHtml, buildText, footerInfoFromEnv, isValidEmail, threadHeaders, unsubscribeMailto } from "./compose.ts";
import * as store from "./store.ts";

export const emailRouter = express.Router();

const wrap =
  (fn: (req: express.Request) => unknown) =>
  async (req: express.Request, res: express.Response) => {
    try {
      res.json((await fn(req)) ?? { ok: true });
    } catch (e) {
      res.status(400).json({ error: (e as Error).message });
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
  if (!plan) return { to, error: "Tageslimit der Absender-Postfächer erreicht" };
  return { to, from: plan.account.user, subject: plan.subject, inThread: !!plan.inReplyTo, text: plan.text, html: plan.html ?? "" };
}));
