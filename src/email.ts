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
import { klartext } from "./texte.ts";
import { blockReasonForEmail } from "./blocklist/store.ts";
import nodemailer from "nodemailer";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { randomBytes } from "node:crypto";
import { db } from "./db.ts";
import { isNetworkError } from "./ausfall.ts";
import type { StepResult } from "./types.ts";
import { formatFrom, pickAccount, requireAccounts, type MailAccount } from "./email/accounts.ts";
import { buildHtml, buildText, footerInfoFromEnv, isValidEmail, threadHeaders, unsubscribeMailto } from "./email/compose.ts";
import { classify, type InboundMail } from "./email/inbound.ts";
import * as store from "./email/store.ts";

type Transport = Pick<ReturnType<typeof nodemailer.createTransport>, "sendMail" | "verify">;
type TransportFactory = (a: MailAccount) => Transport;

const defaultFactory: TransportFactory = (a) =>
  nodemailer.createTransport({
    host: a.smtpHost,
    port: a.smtpPort,
    secure: a.smtpPort === 465,
    requireTLS: a.smtpPort === 587,
    auth: { user: a.login || a.user, pass: a.pass },
  });

let factory: TransportFactory = defaultFactory;
const transports = new Map<string, Transport>();

/** Nur für Tests: SMTP durch eine Attrappe ersetzen. */
export function __setTransportFactory(f: TransportFactory | null): void {
  factory = f ?? defaultFactory;
  transports.clear();
}

export function getTransport(a: MailAccount): Transport {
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

/** Nach Änderungen an den Postfächern: gemerkte Verbindungen verwerfen. */
export function resetTransports(): void {
  transports.clear();
}

/** Prüft SMTP und IMAP eines einzelnen Postfachs (auch eines noch nicht gespeicherten). Wirft eine verständliche Meldung. */
type TestResult = { smtpHost: string; smtpPort: number; login?: string } | void;
let accountTester: ((a: MailAccount) => Promise<TestResult>) | null = null;
/** Nur für Tests: die Verbindungsprüfung ersetzen. */
export function __setAccountTester(f: typeof accountTester): void {
  accountTester = f;
}

/** Alternative Versandserver, falls die Standardeinstellung abgelehnt wird (z. B. alte 1&1-Postfächer bei IONOS). */
function smtpCandidates(a: MailAccount): { host: string; port: number }[] {
  const list = [{ host: a.smtpHost, port: a.smtpPort }];
  if (a.smtpPort !== 465) list.push({ host: a.smtpHost, port: 465 });
  if (a.smtpPort !== 587) list.push({ host: a.smtpHost, port: 587 });
  if (a.smtpHost === "smtp.ionos.de") list.push({ host: "smtp.1und1.de", port: 587 }, { host: "smtp.ionos.com", port: 587 });
  return list;
}

/** Prüft SMTP und IMAP eines einzelnen Postfachs (auch eines noch nicht gespeicherten). Wirft eine verständliche Meldung.
 *  Gibt die funktionierende Versandeinstellung zurück, damit sie gespeichert werden kann. */
export async function testAccount(a: MailAccount): Promise<TestResult> {
  if (accountTester) return accountTester(a);
  // Manche Anbieter (z. B. GMX) sind beim Anmeldenamen empfindlich: Schreibweisen und Kurzform durchprobieren
  const local = (v: string) => v.split("@")[0];
  const variants = [...new Set([a.login || a.user, a.user, local(a.login || a.user), local(a.user)].filter(Boolean))];
  let imapOk = false;
  for (const v of variants) {
    const c0 = imapClient({ ...a, login: v });
    c0.on("error", () => {});
    try {
      await c0.connect();
      await c0.logout();
      a = { ...a, login: v };
      imapOk = true;
      break;
    } catch { /* nächste Schreibweise */ }
  }
  let firstErr = "";
  let working: { host: string; port: number } | null = null;
  for (const c of smtpCandidates(a)) {
    const smtp = nodemailer.createTransport({
      host: c.host, port: c.port, secure: c.port === 465, requireTLS: c.port === 587,
      auth: { user: a.login || a.user, pass: a.pass }, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000,
    });
    try {
      await smtp.verify();
      working = c;
      break;
    } catch (e) {
      if (!firstErr) firstErr = (e as Error).message;
    } finally {
      smtp.close();
    }
  }
  if (!working) {
    const pw = `Angemeldet wurde als „${a.login || a.user}“ (${(a.login || a.user).length} Zeichen). Das Passwort hat ${a.pass.length} Zeichen.`;
    const isAuth = /535|auth|credentials|login/i.test(firstErr);
    let imapInfo = "";
    if (isAuth && imapOk) {
      imapInfo = " Der Empfang funktioniert mit denselben Daten, es liegt also nur am Versand-Server: Das Postfach erlaubt den Versand über externe Programme nicht oder braucht dafür ein anderes Passwort.";
    } else if (isAuth) {
      const c2 = imapClient(a);
      c2.on("error", () => {});
      try {
        await c2.connect();
        await c2.logout();
        imapInfo = " Der Empfang funktioniert mit denselben Daten, es liegt also nur am Versand-Server: Das Postfach erlaubt den Versand über externe Programme nicht oder braucht dafür ein anderes Passwort.";
      } catch {
        imapInfo = " Auch der Empfang wird mit diesen Daten abgelehnt: Benutzername oder Passwort stimmen für den Mailserver nicht.";
      }
    }
    throw new Error(isAuth
      ? `Das Senden mit ${a.user} hat nicht geklappt: Der Server lehnt die Anmeldung ab. ${pw}${imapInfo} Bitte prüfe Adresse und Passwort unter Einstellungen → E-Mail-Postfächer.`
      : `Das Senden mit ${a.user} hat nicht geklappt. ${klartext(new Error(firstErr))} Bitte prüfe die Angaben unter Einstellungen → E-Mail-Postfächer.`);
  }
  if (!imapOk) {
    const client = imapClient(a);
    client.on("error", () => {});
    try {
      await client.connect();
      await client.logout();
    } catch (e) {
      throw new Error(`Das Abrufen mit ${a.user} hat nicht geklappt. ${klartext(e)} Bitte prüfe die Angaben unter Einstellungen → E-Mail-Postfächer.`);
    }
  }
  return { smtpHost: working.host, smtpPort: working.port, login: a.login };
}

/** Prüft die SMTP-Anmeldung aller Postfächer. */
export async function verifySmtp(): Promise<void> {
  for (const a of requireAccounts()) {
    try {
      await getTransport(a).verify();
    } catch (e) {
      throw new Error(`${a.user}: ${klartext(e)}`);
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
      throw new Error(`${a.user}: ${klartext(e)}`);
    }
  }
}

function newMessageId(a: MailAccount): string {
  const domain = a.user.split("@")[1] ?? "localhost";
  return `<${Date.now().toString(36)}.${randomBytes(8).toString("hex")}@${domain}>`;
}

/** Ordnet SMTP-Fehler ein: vorübergehend, Empfänger unbekannt, oder Problem mit dem eigenen Postfach (dann Planer anhalten). */
export function smtpErrorResult(e: unknown, to: string): StepResult {
  const err = e as { message?: string; code?: string; command?: string; responseCode?: number; response?: string };
  const msg = (err.response || err.message || String(e)).slice(0, 300);
  const code = err.responseCode ?? Number(msg.match(/\b([45]\d\d)\b/)?.[1] ?? NaN);
  if (err.code === "EAUTH" || code === 535 || code === 534) {
    return { kind: "pause", detail: `IONOS-Anmeldung fehlgeschlagen, bitte Passwort prüfen: ${msg}` };
  }
  // Probleme auf unserer Seite: Absender abgelehnt, Relay verweigert, Spam-/Limit-Schutz
  if (/5\.1\.[78]\b|5\.7\.\d|sender|relay|spam|policy|blocked|blacklist|rate limit|too many/i.test(msg)) {
    return { kind: "pause", detail: `IONOS lehnt den Versand ab (Absender, Spam- oder Limit-Schutz). Bitte prüfen: ${msg}` };
  }
  // Nur eindeutig empfängerbezogene Fehler sperren die Adresse
  if (
    /5\.1\.(1|2|10)\b/.test(msg) ||
    ((code === 550 || code === 551) && /user unknown|unknown user|no such user|recipient|mailbox (unavailable|not found)|does not exist|existiert nicht/i.test(msg))
  ) {
    store.suppress(to, "bounce");
    return { kind: "skip", detail: `Adresse existiert nicht: ${msg}` };
  }
  const connLevel = ["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS", "ECONNRESET", "EPIPE"].includes(err.code ?? "");
  // Brach die Verbindung ab, während der Text übertragen wurde, ist unklar, ob die Mail noch ankam: nicht wiederholen
  if (connLevel && /^(DATA|SEND|API)/i.test(err.command ?? "")) {
    return { kind: "fail", unsure: true, detail: "Unklar, ob die E-Mail noch angekommen ist, weil die Verbindung beim Senden abbrach. Bitte im Postfach unter „Gesendet“ nachsehen, es wurde nichts doppelt gesendet." };
  }
  if ((code >= 400 && code < 500) || connLevel) {
    return { kind: "retry_later", minutes: 60, detail: err.code && !/^E[A-Z]+/.test(msg) ? `${err.code}: ${msg}` : msg };
  }
  return { kind: "fail", detail: msg };
}

/** Aufeinanderfolgende vorübergehende Fehler pro Postfach (Netzwerk, 4xx). */
const failures = new Map<string, number>();

/**
 * Begrenzt "später erneut versuchen": Nach EMAIL_MAX_TEMP_FAILURES (Standard 3) vorübergehenden Fehlern
 * in Folge pausiert der Planer, statt z. B. bei falscher SMTP-Einstellung endlos stündlich neu zu versuchen.
 */
export function withFailureLimit(account: string, r: StepResult): StepResult {
  if (r.kind !== "retry_later") return r;
  const n = (failures.get(account) ?? 0) + 1;
  failures.set(account, n);
  // Fehlendes Internet ist kein Fehler der Einstellungen: dafür gilt ein höheres Limit (der Planer wartet dann von selbst)
  const net = isNetworkError(r.detail) || isNetworkError(String(r.detail).split(":")[0]);
  const max = net ? Math.max(1, Number(process.env.EMAIL_MAX_NET_FAILURES ?? 48) || 48) : Math.max(1, Number(process.env.EMAIL_MAX_TEMP_FAILURES ?? 3) || 3);
  if (n >= max) {
    failures.delete(account);
    return { kind: "pause", detail: `${n} Versandfehler in Folge bei ${account}, bitte prüfe Postfach-Angaben und Internet unter Einstellungen → E-Mail-Postfächer. Letzter Fehler: ${r.detail ?? ""}` };
  }
  return { ...r, detail: `${r.detail ?? ""} (Versuch ${n} von ${max})` };
}

export interface SendPlan {
  account: MailAccount;
  subject: string;
  rootSubject: string;
  inReplyTo?: string;
  references?: string[];
  text: string;
  html?: string;
  mailto: string;
}

/**
 * Legt fest, wie die Mail an `to` aussieht: Absender-Postfach, Betreff/Verlauf, Footer.
 * Wird von sendEmail und von der Vorschau genutzt, damit beide gleich sind.
 * Gibt null zurück, wenn alle passenden Postfächer ihr Tageslimit erreicht haben.
 */
export function planSend(to: string, subject: string, text: string, accounts = requireAccounts()): SendPlan | null {
  const parent = store.lastSentTo(to);
  const account = pickAccount(accounts, (u) => store.sentTodayBy(u), parent?.account);
  if (!account) return null;
  const th = threadHeaders(subject, parent && parent.account === account.user ? parent : null);
  const mailto = unsubscribeMailto(account.user, store.tokenFor(to));
  const footer = footerInfoFromEnv(account.fromName);
  const html = (process.env.EMAIL_HTML ?? "true").toLowerCase() !== "false";
  return {
    account,
    subject: th.subject,
    rootSubject: th.rootSubject,
    inReplyTo: th.inReplyTo,
    references: th.references,
    text: buildText(text, footer, mailto),
    html: html ? buildHtml(text, footer, mailto) : undefined,
    mailto,
  };
}

export async function sendEmail(to: string, subject: string, text: string): Promise<StepResult> {
  to = to.trim().toLowerCase();
  if (!isValidEmail(to)) return { kind: "skip", detail: `Ungültige E-Mail-Adresse: ${to}` };
  if (isUnsubscribed(to)) return { kind: "skip", detail: "Empfänger steht auf der Sperrliste" };
  const blocked = blockReasonForEmail(to);
  if (blocked) return { kind: "skip", detail: `Gesperrt: ${blocked}` };

  const plan = planSend(to, subject, text);
  if (!plan) return { kind: "retry_later", minutes: 90, detail: "Tageslimit der Absender-Postfächer erreicht" };
  const messageId = newMessageId(plan.account);

  try {
    await getTransport(plan.account).sendMail({
      from: formatFrom(plan.account),
      to,
      subject: plan.subject,
      messageId,
      inReplyTo: plan.inReplyTo,
      references: plan.references,
      text: plan.text,
      html: plan.html,
      headers: { "List-Unsubscribe": `<${plan.mailto}>` },
    });
  } catch (e) {
    return withFailureLimit(plan.account.user, smtpErrorResult(e, to));
  }
  failures.delete(plan.account.user);
  // Die Mail ist raus. Lässt sich der Verlauf nicht speichern (Datenbank gesperrt, Platte voll), ist das kein Grund, sie noch einmal zu senden
  try {
    store.recordSent({
      account: plan.account.user,
      to,
      messageId,
      subject: plan.subject,
      rootSubject: plan.rootSubject,
      references: plan.references ?? [],
    });
  } catch (err) {
    console.error("[E-Mail] Verlauf nicht gespeichert:", (err as Error).message);
  }
  return { kind: "done", detail: `von ${plan.account.user}${plan.inReplyTo ? " (im Verlauf)" : ""}` };
}

export function imapClient(a: MailAccount): ImapFlow {
  return new ImapFlow({
    host: a.imapHost,
    port: a.imapPort,
    secure: true,
    auth: { user: a.login || a.user, pass: a.pass },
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
 * Eine kaputte Mail wird als "error" vermerkt, damit sie die Auswertung nicht dauerhaft blockiert.
 */
export async function processInbound(key: string, account: string, source: Buffer, ownAddresses: string[]): Promise<InboundResult | null> {
  if (store.inboundSeen(key)) return null;
  let mail: InboundMail;
  try {
    mail = await toInboundMail(source);
  } catch (e) {
    store.recordInbound({ key, account, from: "", kind: "error", emails: [], subject: "", detail: `Nicht lesbar: ${(e as Error).message}`.slice(0, 300) });
    return { kind: "error", emails: [] };
  }
  const c = classify(mail, {
    ownAddresses,
    recipientOfMessageId: store.recipientOfMessageId,
    recipientOfToken: store.recipientOfToken,
    wasSentTo: store.wasSentTo,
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

const LOOKBACK_MS = 7 * 24 * 3600 * 1000;

/**
 * Liest neue Mails aller Postfächer und liefert die Adressen, deren Sequenz gestoppt werden soll.
 * Es wird immer mindestens 7 Tage zurückgeschaut; bereits verarbeitete Mails werden übersprungen.
 * So geht nichts verloren, wenn ein Postfach zwischendurch nicht erreichbar war.
 * Fehler bei einem Postfach oder einer einzelnen Mail stoppen die übrigen nicht.
 * Abmeldungen und dauerhafte Bounces landen zusätzlich auf der Sperrliste.
 */
export async function fetchRepliesSince(since: Date): Promise<Set<string>> {
  const accounts = requireAccounts();
  const own = accounts.map((a) => a.user);
  const folders = (process.env.EMAIL_IMAP_FOLDERS ?? "INBOX")
    .split(",")
    .map((f) => f.trim())
    .filter(Boolean);
  const from = new Date(Math.min(since.getTime(), Date.now() - LOOKBACK_MS));
  const result = new Set<string>();
  const errors: string[] = [];

  for (const a of accounts) {
    const client = imapClient(a);
    try {
      await client.connect();
    } catch (e) {
      errors.push(`${a.user}: ${(e as Error).message}`);
      continue;
    }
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
          const keyOf = (uid: number, mid?: string) => mid || `${a.user}/${folder}/${validity}/${uid}`;
          const fresh: number[] = [];
          for await (const msg of client.fetch({ since: from }, { uid: true, envelope: true }, { uid: true })) {
            if (!store.inboundSeen(keyOf(msg.uid, msg.envelope?.messageId))) fresh.push(msg.uid);
          }
          for (const uid of fresh) {
            try {
              const msg = await client.fetchOne(String(uid), { uid: true, envelope: true, source: true }, { uid: true });
              if (!msg || !msg.source) continue;
              const r = await processInbound(keyOf(msg.uid, msg.envelope?.messageId), a.user, msg.source, own);
              if (r && stops(r.kind)) for (const e of r.emails) result.add(e);
            } catch (e) {
              errors.push(`${a.user}/${folder} UID ${uid}: ${(e as Error).message}`);
            }
          }
        } catch (e) {
          errors.push(`${a.user}/${folder}: ${(e as Error).message}`);
        } finally {
          lock.release();
        }
      }
    } finally {
      await client.logout().catch(() => {});
    }
  }
  if (errors.length) console.error(`[IMAP] ${errors.length} Fehler:\n  ${errors.join("\n  ")}`);
  return result;
}
