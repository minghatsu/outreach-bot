/**
 * Einordnung eingehender Mails: echte Antwort, Abmeldung, Abwesenheitsnotiz oder Unzustellbarkeit (Bounce).
 * Reine Funktionen ohne Netzwerk, damit sie gut testbar sind.
 */
import { FOOTER_MARKER, tokenFromSubject } from "./compose.ts";

export type InboundKind = "reply" | "unsubscribe" | "auto_reply" | "bounce_hard" | "bounce_soft" | "info" | "own" | "error";

export interface InboundMail {
  from: string;
  subject: string;
  /** Nur Text-Teil (ohne HTML) */
  text: string;
  headers: Record<string, string>;
  inReplyTo: string | null;
  references: string[];
  /** Rohquelle (für Bounce-Berichte) */
  raw: string;
  contentType: string;
}

export interface Classified {
  kind: InboundKind;
  /** Adressen, deren Sequenzen gestoppt werden sollen bzw. die gesperrt werden */
  emails: string[];
  detail: string;
}

export interface LookupCtx {
  ownAddresses: string[];
  /** Empfänger einer von uns gesendeten Message-ID */
  recipientOfMessageId: (id: string) => string | null;
  /** Empfänger zu einem Abmelde-Code */
  recipientOfToken: (token: string) => string | null;
  /** Haben wir an diese Adresse schon geschrieben? (Schutz vor gefälschten Bounces) */
  wasSentTo: (email: string) => boolean;
}

const lc = (s: string) => s.trim().toLowerCase();

/** Entfernt Zitate und unseren Footer, damit nur der neue Text der Antwort übrig bleibt. */
export function stripQuoted(text: string): string {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const l = line.trim();
    if (
      /^(am|on)\s.+(schrieb|wrote)\s*.*:?$/i.test(l) ||
      /^-{2,}\s*(original|ursprüngliche|weitergeleitete)\s*(message|nachricht)/i.test(l) ||
      /^_{5,}$/.test(l) ||
      /^(von|from)\s*:\s*.+@/i.test(l) ||
      l.includes(FOOTER_MARKER)
    ) {
      break;
    }
    if (l.startsWith(">")) continue;
    out.push(line);
  }
  return out.join("\n").trim();
}

const UNSUB_RE =
  /\b(abmelden|abmeldung|abbestellen|austragen|unsubscribe|remove me)\b|keine\s+(weiteren\s+)?(e-?mails?|mails|nachrichten)|nicht\s+mehr\s+(kontaktieren|anschreiben|schreiben)/i;

const AUTO_SUBJECT_RE =
  /^(abwesenheit|abwesenheitsnotiz|automatische antwort|auto(matic)?[\s-]?reply|autoreply|out of (the )?office|ich bin (bis|ab|derzeit|zurzeit) |i am (currently )?(out|away)|urlaub)/i;

export function isAutoReply(m: Pick<InboundMail, "headers" | "subject">): boolean {
  const h = m.headers;
  const auto = h["auto-submitted"];
  if (auto && lc(auto) !== "no") return true;
  if (h["x-autoreply"] || h["x-autorespond"] || h["x-autoresponse"]) return true;
  if (lc(h["precedence"] ?? "") === "auto_reply") return true;
  if (/^(oof|autoreply)$/i.test(h["x-auto-response-suppress"] ?? "") && AUTO_SUBJECT_RE.test(m.subject)) return true;
  return AUTO_SUBJECT_RE.test(m.subject.trim());
}

export function isBounce(m: Pick<InboundMail, "from" | "subject" | "contentType">): boolean {
  if (/report-type\s*=\s*"?delivery-status/i.test(m.contentType)) return true;
  const fromSys = /^(mailer-daemon|postmaster|mail-daemon|mailerdaemon)@/i.test(m.from);
  const subj =
    /(undeliver|unzustellbar|nicht zustellbar|delivery (status notification|failure|has failed)|returned mail|failure notice|mail delivery failed|zustellung fehlgeschlagen)/i.test(
      m.subject,
    );
  return fromSys || (subj && /daemon|postmaster|mailer/i.test(m.from));
}

/** Zieht fehlgeschlagene Empfänger und den Status (5.x.x = dauerhaft, 4.x.x = vorübergehend) aus einem Bounce. */
export function parseBounce(raw: string): { recipients: string[]; status: string | null } {
  const recipients = new Set<string>();
  for (const m of raw.matchAll(/^(?:final|original)-recipient:\s*rfc822;\s*<?([^\s>]+@[^\s>]+)>?/gim)) {
    recipients.add(lc(m[1]!));
  }
  // Exim/Postfix-Klartext: "  someone@example.com\n    host ... said: 550 ..."
  if (recipients.size === 0) {
    for (const m of raw.matchAll(/^\s*<?([^\s<>@]+@[^\s<>@]+\.[a-z]{2,})>?:?\s*$/gim)) recipients.add(lc(m[1]!));
  }
  const status = raw.match(/^status:\s*([245]\.\d{1,3}\.\d{1,3})/im)?.[1] ?? raw.match(/\b([45]\.\d\.\d{1,3})\b/)?.[1] ?? null;
  return { recipients: [...recipients], status };
}

/** Sucht in der Rohquelle Message-IDs, die wir selbst gesendet haben (Bounce enthält meist die Originalmail). */
function ourRecipientsInRaw(raw: string, ctx: LookupCtx): string[] {
  const out = new Set<string>();
  for (const m of raw.matchAll(/<([^<>\s]+@[^<>\s]+)>/g)) {
    const r = ctx.recipientOfMessageId(`<${m[1]}>`);
    if (r) out.add(r);
  }
  return [...out];
}

export function classify(m: InboundMail, ctx: LookupCtx): Classified {
  const from = lc(m.from);
  const own = ctx.ownAddresses.map(lc);

  if (isBounce(m)) {
    const parsed = parseBounce(m.raw);
    const known = ourRecipientsInRaw(m.raw, ctx);
    // Nur Adressen sperren, an die wir wirklich geschrieben haben
    // Nur Adressen sperren, an die wir wirklich geschrieben haben. Bounce-Mails kann jeder fälschen.
    const emails = [...new Set([...known, ...parsed.recipients.filter((r) => ctx.wasSentTo(r))])].filter((r) => !own.includes(r));
    // 5.x.x = dauerhaft; ohne lesbaren Status nur bei eindeutigem Fehler-Betreff; 2.x.x = nur Zustellbericht
    const failedSubject = /(undeliver|unzustellbar|nicht zustellbar|delivery failed|mail delivery failed|failure|fehlgeschlagen|returned mail)/i.test(m.subject);
    const st = parsed.status;
    const kind: InboundKind = st?.startsWith("5") || (!st && failedSubject) ? "bounce_hard" : st?.startsWith("2") ? "info" : "bounce_soft";
    return {
      kind,
      emails,
      detail: `Unzustellbar${parsed.status ? ` (${parsed.status})` : ""}: ${m.subject}`.slice(0, 300),
    };
  }

  if (own.includes(from)) return { kind: "own", emails: [], detail: "eigene Mail" };

  // Empfänger, auf dessen Mail geantwortet wurde (falls von anderer Adresse geantwortet wird)
  const linked = [m.inReplyTo, ...m.references]
    .filter((x): x is string => !!x)
    .map((id) => ctx.recipientOfMessageId(id))
    .filter((x): x is string => !!x);
  const emails = [...new Set([from, ...linked])];

  const token = tokenFromSubject(m.subject);
  if (token) {
    const r = ctx.recipientOfToken(token);
    return { kind: "unsubscribe", emails: [...new Set([...(r ? [r] : []), from])], detail: "Abmeldelink genutzt" };
  }

  const fresh = stripQuoted(m.text);
  const subjectOwn = m.subject.replace(/^\s*((re|aw|wg|fw|fwd)\s*:\s*)+/i, "");
  // Abmeldung nur, wenn das Wort im neuen Text oder im Betreff steht, nicht im zitierten Footer
  if (UNSUB_RE.test(fresh.slice(0, 600)) || /^\s*(abmelden|unsubscribe|austragen|stop)\b/i.test(subjectOwn)) {
    return { kind: "unsubscribe", emails, detail: "Abmeldung per Antwort" };
  }
  if (isAutoReply(m)) return { kind: "auto_reply", emails, detail: m.subject.slice(0, 200) };
  return { kind: "reply", emails, detail: fresh.slice(0, 200) || m.subject.slice(0, 200) };
}
