/**
 * E-Mail über das eigene IONOS-Postfach: Versand per SMTP, Antworterkennung per IMAP.
 */
import nodemailer from "nodemailer";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { db } from "./db.ts";
import type { StepResult } from "./types.ts";

function cfg() {
  const user = process.env.MAIL_USER;
  const pass = process.env.MAIL_PASSWORD;
  if (!user || !pass) throw new Error("MAIL_USER und MAIL_PASSWORD fehlen in der .env-Datei");
  return {
    user,
    pass,
    fromName: process.env.MAIL_FROM_NAME ?? "",
    smtpHost: process.env.SMTP_HOST ?? "smtp.ionos.de",
    smtpPort: Number(process.env.SMTP_PORT ?? 587),
    imapHost: process.env.IMAP_HOST ?? "imap.ionos.de",
    imapPort: Number(process.env.IMAP_PORT ?? 993),
  };
}

let transport: nodemailer.Transporter | null = null;
function getTransport() {
  if (transport) return transport;
  const c = cfg();
  transport = nodemailer.createTransport({
    host: c.smtpHost,
    port: c.smtpPort,
    secure: c.smtpPort === 465,
    requireTLS: c.smtpPort === 587,
    auth: { user: c.user, pass: c.pass },
  });
  return transport;
}

export function isUnsubscribed(email: string): boolean {
  return !!db.prepare("SELECT 1 FROM unsubscribes WHERE email = ?").get(email.toLowerCase());
}

export async function verifySmtp(): Promise<void> {
  await getTransport().verify();
}

export async function sendEmail(to: string, subject: string, text: string): Promise<StepResult> {
  if (isUnsubscribed(to)) return { kind: "skip", detail: "Empfänger hat sich abgemeldet" };
  const c = cfg();
  const footer =
    "\n\n--\nFalls du keine weiteren Nachrichten von mir möchtest, antworte einfach mit „Abmelden“.";
  try {
    await getTransport().sendMail({
      from: c.fromName ? `"${c.fromName}" <${c.user}>` : c.user,
      to,
      subject,
      text: text + footer,
      headers: { "List-Unsubscribe": `<mailto:${c.user}?subject=Abmelden>` },
    });
    return { kind: "done" };
  } catch (e) {
    const err = e as Error & { responseCode?: number };
    // 5xx = dauerhaft abgelehnt (z. B. Adresse existiert nicht): nicht erneut versuchen.
    if (err.responseCode && err.responseCode >= 500) {
      return { kind: "skip", detail: `E-Mail abgelehnt (${err.responseCode}): ${err.message}` };
    }
    // Alles andere (4xx, Netzwerk) zählt als Fehlversuch; nach 3 Versuchen gibt der Planer auf.
    return { kind: "fail", detail: err.message };
  }
}

/** Nur den eigenen Text der Antwort betrachten, ohne zitierte Originalmail. */
export function ownReplyText(text: string): string {
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  for (const line of lines) {
    if (/^\s*>/.test(line)) break;
    if (/^\s*(am|on)\b.*(schrieb|wrote)/i.test(line)) break;
    if (/^\s*-{2,}\s*(original|ursprüngliche)/i.test(line)) break;
    if (/^\s*(von|from):\s/i.test(line)) break;
    if (/^\s*--\s*$/.test(line)) break;
    out.push(line);
  }
  return out.join("\n").trim();
}

export function wantsUnsubscribe(subject: string, text: string): boolean {
  const re = /\b(abmelden|abmeldung|unsubscribe|austragen|keine weiteren (mails|e-mails|nachrichten))\b/i;
  const subj = subject.replace(/^\s*(re|aw|antw|wg|fwd?)\s*:\s*/gi, "");
  if (re.test(subj)) return true;
  const own = ownReplyText(text);
  // Nur kurze Antworten werten, damit „Gerne, ... nicht abmelden“-Sätze in langen Mails nicht zählen
  return own.length > 0 && own.length < 300 && re.test(own);
}

/**
 * Liest neue Mails im Posteingang seit `since` und liefert die Absenderadressen.
 * Mails mit "Abmelden"/"unsubscribe" im Betreff oder Text landen auf der Sperrliste.
 */
export async function fetchRepliesSince(since: Date): Promise<Set<string>> {
  const c = cfg();
  const client = new ImapFlow({
    host: c.imapHost,
    port: c.imapPort,
    secure: true,
    auth: { user: c.user, pass: c.pass },
    logger: false,
  });
  const senders = new Set<string>();
  await client.connect();
  const lock = await client.getMailboxLock("INBOX");
  try {
    for await (const msg of client.fetch({ since }, { envelope: true, source: true })) {
      const from = msg.envelope?.from?.[0]?.address?.toLowerCase();
      if (!from) continue;
      senders.add(from);
      const subject = msg.envelope?.subject ?? "";
      const text = msg.source ? ((await simpleParser(msg.source)).text ?? "") : "";
      if (wantsUnsubscribe(subject, text)) {
        db.prepare("INSERT OR IGNORE INTO unsubscribes (email) VALUES (?)").run(from);
      }
    }
  } finally {
    lock.release();
    await client.logout();
  }
  return senders;
}
