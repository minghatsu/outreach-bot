/**
 * E-Mail über das eigene IONOS-Postfach: Versand per SMTP, Antworterkennung per IMAP.
 *
 * Schnittstelle für den Planer (engine.ts) bleibt gleich:
 *   sendEmail(to, subject, text)  → StepResult
 *   fetchRepliesSince(since)      → Adressen, deren Sequenz gestoppt wird
 *
 * Neu:
 * - mehrere Absender-Postfächer (MAIL_USER_2 …) mit eigenem Tageslimit, Folge-Mails immer vom selben Postfach
 * - Betreff mit "Re:" → Folge-Mail im selben Verlauf (In-Reply-To/References)
 * - Text + schlichte HTML-Variante, Footer mit Impressum und persönlichem Abmeldelink
 * - Posteingang: Antwort, Abmeldung, Abwesenheitsnotiz und Bounce werden unterschieden;
 *   Bounces und Abmeldungen landen auf der Sperrliste, Abwesenheitsnotizen stoppen nichts
 */
import nodemailer from "nodemailer";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { randomBytes } from "node:crypto";
import { db } from "./db.ts";
import type { StepResult } from "./types.ts";
import { formatFrom, loadAccounts, pickAccount, requireAccounts, type MailAccount } from "./email/accounts.ts";
import {
  buildHtml,
  buildText,
  footerInfoFromEnv,
  isValidEmail,
  threadHeaders,
  unsubscribeMailto,
} from "./email/compose.ts";
import { classify, type InboundMail } from "./email/inbound.ts";
import * as store from "./email/store.ts";

type Transport = Pick<nodemailer.Transporter, "sendMail" | "verify">;
type TransportFactory = (a: MailAccount) => Transport;

const defaultFactory: TransportFactory = (a) =>
  nodemailer.createTransport({
    host: a.smtpHost,
    port: a.smtpPort,
    secure: a.smtpPort === 465,
    requireTLS: a.smtpPort === 587,
    auth: { user: a.user, pass: a.pass },
  });

let factory: TransportFactory = defaultFactory;
const transports = new Map<string, Transport>();

/** Nur für Tests: SMTP durch eine Attrappe ersetzen. */
export function __setTransportFactory(f: TransportFactory | null): void {
  factory = f ?? defaultFactory;
  transports.clear();
}

function getTransport(a: MailAccount): Transport {
  let t = transports.get(a.user);
  if (!t) {
    t = factory(a);
    transports.set(a.user, t);
  }
  return t;
}

export function isUnsubscribed(email: string): boolean {
  return !!db.prepare("SELECT 1 FROM unsubscribes WHERE email = ?").get(email.trim().toLowerCase());
}

/** Prüft die SMTP-Anmeldung aller Postfächer. */
export async function verifySmtp(): Promise<void> {
  for (const a of requireAccounts()) {
    try {
      await getTransport(a).verify();
    } catch (e) {
      throw new Error(`${a.user}: ${(e as Error).message}`);
    }
  }
}

/** Prüft die IMAP-Anmeldung aller Postfächer. */
export async function verifyImap(): Promise<void> {
  for (const a of requireAccounts()) {
    const client = imapClient(a);
    try {
      await client.connect();
      await client.logout();
    } catch (e) {
      throw new Error(`${a.user}: ${(e as Error).message}`);
    }
  }
}

function newMessageId(a: MailAccount): string {
  const domain = a.user.split("@")[1] ?? "localhost";
  return `<${Date.now().toString(36)}.${randomBytes(8).toString("hex")}@${domain}>`;
}

/** Ordnet SMTP-Fehler ein: vorübergehend, Adresse ungültig, oder Problem mit dem Postfach (dann Planer anhalten). */
export function smtpErrorResult(e: unknown, to: string): StepResult {
  const err = e as { message?: string; code?: string; responseCode?: number; response?: string };
  const msg = (err.response || err.message || String(e)).slice(0, 300);
  const code = err.responseCode ?? Number(msg.match(/\b([45]\d\d)\b/)?.[1] ?? NaN);
  if (err.code === "EAUTH" || code === 535 || code === 534) {
    return { kind: "pause", detail: `IONOS-Anmeldung fehlgeschlagen, bitte Passwort prüfen: ${msg}` };
  }
  if (/5\.7\.\d|spam|policy|blocked|blacklist|rate limit|too many/i.test(msg)) {
    return { kind: "pause", detail: `IONOS lehnt den Versand ab (Spam-/Limit-Schutz). Bitte prüfen: ${msg}` };
  }
  if (code === 550 || code === 551 || code === 553 || /5\.1\.[0-9]/.test(msg)) {
    store.suppress(to, "bounce");
    return { kind: "skip", detail: `Adresse existiert nicht: ${msg}` };
  }
  if ((code >= 400 && code < 500) || ["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS", "ECONNRESET"].includes(err.code ?? "")) {
    return { kind: "retry_later", minutes: 60, detail: msg };
  }
  return { kind: "fail", detail: msg };
}

export async function sendEmail(to: string, subject: string, text: string): Promise<StepResult> {
  to = to.trim().toLowerCase();
  if (!isValidEmail(to)) return { kind: "skip", detail: `Ungültige E-Mail-Adresse: ${to}` };
  if (isUnsubscribed(to)) return { kind: "skip", detail: "Empfänger steht auf der Sperrliste" };

  const accounts = requireAccounts();
  const parent = store.lastSentTo(to);
  const account = pickAccount(accounts, (u) => store.sentTodayBy(u), parent?.account);
  if (!account) {
    return { kind: "retry_later", minutes: 90, detail: "Tageslimit der Absender-Postfächer erreicht" };
  }

  const th = threadHeaders(subject, parent && parent.account === account.user ? parent : null);
  const mailto = unsubscribeMailto(account.user, store.tokenFor(to));
  const footer = footerInfoFromEnv(account.fromName);
  const messageId = newMessageId(account);
  const html = (process.env.EMAIL_HTML ?? "true").toLowerCase() !== "false";

  try {
    await getTransport(account).sendMail({
      from: formatFrom(account),
      to,
      subject: th.subject,
      messageId,
      inReplyTo: th.inReplyTo,
      references: th.references,
      text: buildText(text, footer, mailto),
      html: html ? buildHtml(text, footer, mailto) : undefined,
      headers: { "List-Unsubscribe": `<${mailto}>` },
    });
  } catch (e) {
    return smtpErrorResult(e, to);
  }
  store.recordSent({
    account: account.user,
    to,
    messageId,
    subject: th.subject,
    rootSubject: th.rootSubject,
    references: th.references ?? [],
  });
  return { kind: "done", detail: `von ${account.user}${th.inReplyTo ? " (im Verlauf)" : ""}` };
}

function imapClient(a: MailAccount): ImapFlow {
  return new ImapFlow({
    host: a.imapHost,
    port: a.imapPort,
    secure: true,
    auth: { user: a.user, pass: a.pass },
    logger: false,
  });
}

function headerMap(lines: ReadonlyArray<{ key: string; line: string }>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { key, line } of lines) {
    const v = line.slice(line.indexOf(":") + 1).trim();
    out[key.toLowerCase()] = out[key.toLowerCase()] ? `${out[key.toLowerCase()]}, ${v}` : v;
  }
  return out;
}

export async function toInboundMail(source: Buffer): Promise<InboundMail> {
  const p = await simpleParser(source);
  const refs = p.references ? (Array.isArray(p.references) ? p.references : [p.references]) : [];
  const headers = headerMap(p.headerLines ?? []);
  return {
    from: p.from?.value?.[0]?.address?.toLowerCase() ?? "",
    subject: p.subject ?? "",
    text: p.text ?? "",
    headers,
    inReplyTo: p.inReplyTo ?? null,
    references: refs,
    raw: source.toString("utf8").slice(0, 200_000),
    contentType: headers["content-type"] ?? "",
  };
}

export interface InboundResult {
  kind: string;
  emails: string[];
}

/**
 * Wertet eine eingehende Mail aus und speichert das Ergebnis. Gibt null zurück, wenn sie schon verarbeitet war.
 */
export async function processInbound(key: string, account: string, source: Buffer, ownAddresses: string[]): Promise<InboundResult | null> {
  if (store.inboundSeen(key)) return null;
  const mail = await toInboundMail(source);
  const c = classify(mail, {
    ownAddresses,
    recipientOfMessageId: store.recipientOfMessageId,
    recipientOfToken: store.recipientOfToken,
  });
  if (c.kind === "bounce_hard") for (const e of c.emails) store.suppress(e, "bounce");
  if (c.kind === "unsubscribe") for (const e of c.emails) store.suppress(e, "abgemeldet");
  store.recordInbound({ key, account, from: mail.from, kind: c.kind, emails: c.emails, subject: mail.subject, detail: c.detail });
  return { kind: c.kind, emails: c.emails };
}

/** Welche Ergebnisse stoppen eine Sequenz? Abwesenheitsnotizen und vorübergehende Bounces nicht (einstellbar). */
function stops(kind: string): boolean {
  if (kind === "auto_reply") return (process.env.EMAIL_STOP_ON_AUTOREPLY ?? "false").toLowerCase() === "true";
  return kind === "reply" || kind === "unsubscribe" || kind === "bounce_hard";
}

/**
 * Liest neue Mails aller Postfächer seit `since` und liefert die Adressen, deren Sequenz gestoppt werden soll.
 * Bereits verarbeitete Mails werden übersprungen (IMAP kann nur tageweise filtern).
 * Abmeldungen und dauerhafte Bounces landen zusätzlich auf der Sperrliste.
 */
export async function fetchRepliesSince(since: Date): Promise<Set<string>> {
  const accounts = loadAccounts();
  if (accounts.length === 0) throw new Error("MAIL_USER und MAIL_PASSWORD fehlen in der .env-Datei");
  const own = accounts.map((a) => a.user);
  const folders = (process.env.EMAIL_IMAP_FOLDERS ?? "INBOX")
    .split(",")
    .map((f) => f.trim())
    .filter(Boolean);
  const result = new Set<string>();

  for (const a of accounts) {
    const client = imapClient(a);
    await client.connect();
    try {
      for (const folder of folders) {
        let lock;
        try {
          lock = await client.getMailboxLock(folder);
        } catch {
          console.warn(`[IMAP] Ordner "${folder}" in ${a.user} nicht gefunden, übersprungen`);
          continue;
        }
        try {
          const validity = String(client.mailbox && typeof client.mailbox === "object" ? client.mailbox.uidValidity : "0");
          const fresh: number[] = [];
          for await (const msg of client.fetch({ since }, { uid: true, envelope: true })) {
            const key = msg.envelope?.messageId || `${a.user}/${folder}/${validity}/${msg.uid}`;
            if (!store.inboundSeen(key)) fresh.push(msg.uid);
          }
          for (const uid of fresh) {
            const msg = await client.fetchOne(String(uid), { uid: true, envelope: true, source: true }, { uid: true });
            if (!msg || !msg.source) continue;
            const key = msg.envelope?.messageId || `${a.user}/${folder}/${validity}/${msg.uid}`;
            const r = await processInbound(key, a.user, msg.source, own);
            if (r && stops(r.kind)) for (const e of r.emails) result.add(e);
          }
        } finally {
          lock.release();
        }
      }
    } finally {
      await client.logout().catch(() => {});
    }
  }
  return result;
}
