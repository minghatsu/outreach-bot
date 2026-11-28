/**
 * Baut die ausgehende Mail: Footer mit Pflichtangaben und Abmeldelink, HTML-Variante, Verlauf (Re:).
 */
import { createHmac } from "node:crypto";

export interface FooterInfo {
  fromName: string;
  /** z. B. "Muster GmbH" */
  company: string;
  /** z. B. "Musterstraße 1, 12345 Musterstadt" */
  address: string;
  /** optionale Signatur, "\n" erlaubt */
  signature: string;
}

export function footerInfoFromEnv(fromName: string, env: NodeJS.ProcessEnv = process.env): FooterInfo {
  return {
    fromName,
    company: env.SENDER_COMPANY ?? "",
    address: env.SENDER_ADDRESS ?? "",
    signature: (env.EMAIL_SIGNATURE ?? "").replace(/\\n/g, "\n"),
  };
}

/** Kurzer, nicht erratbarer Abmelde-Code pro Empfänger. */
export function unsubscribeToken(email: string, secret: string): string {
  return createHmac("sha256", secret).update(email.trim().toLowerCase()).digest("hex").slice(0, 12);
}

export const UNSUB_SUBJECT_PREFIX = "Abmelden";

export function unsubscribeMailto(fromAddress: string, token: string): string {
  return `mailto:${fromAddress}?subject=${encodeURIComponent(`${UNSUB_SUBJECT_PREFIX} ${token}`)}`;
}

/** Erkennt den Abmelde-Code im Betreff einer eingehenden Mail. */
export function tokenFromSubject(subject: string): string | null {
  const m = subject.match(/abmelden\s+([0-9a-f]{12})\b/i);
  return m ? m[1]!.toLowerCase() : null;
}

/** Erkennungszeichen unseres Footers, damit zitierte Footer in Antworten nicht als Abmeldung zählen. */
export const FOOTER_MARKER = "Keine weiteren E-Mails gewünscht?";

export function buildText(body: string, f: FooterInfo, mailto: string): string {
  const lines: string[] = [body.trimEnd()];
  if (f.signature) lines.push("", f.signature);
  lines.push("", "--");
  const imprint = [f.company, f.address].filter(Boolean).join(" · ");
  if (imprint) lines.push(imprint);
  lines.push(`${FOOTER_MARKER} Antworte einfach mit „Abmelden“ oder nutze diesen Link: ${mailto}`);
  return lines.join("\n");
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Text zu schlichtem HTML (Absätze, klickbare Links). Schlichtes HTML landet seltener im Spam als Newsletter-Layouts. */
export function textToHtml(text: string): string {
  const URL_RE = /https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]]/g;
  const linkify = (para: string) => {
    let out = "";
    let last = 0;
    for (const m of para.matchAll(URL_RE)) {
      out += esc(para.slice(last, m.index)) + `<a href="${esc(m[0])}">${esc(m[0])}</a>`;
      last = m.index! + m[0].length;
    }
    return out + esc(para.slice(last));
  };
  return text
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 1em">${linkify(p).replace(/\n/g, "<br>")}</p>`)
    .join("\n");
}

export function buildHtml(body: string, f: FooterInfo, mailto: string): string {
  const imprint = [f.company, f.address].filter(Boolean).map(esc).join(" · ");
  return [
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#222">`,
    textToHtml(body.trimEnd()),
    f.signature ? textToHtml(f.signature) : "",
    `<p style="margin:2em 0 0;font-size:12px;color:#777">`,
    imprint ? `${imprint}<br>` : "",
    `${esc(FOOTER_MARKER)} Antworte einfach mit „Abmelden“ oder <a href="${esc(mailto)}" style="color:#777">melde dich hier ab</a>.`,
    `</p></div>`,
  ].join("");
}

/** Betreff ohne führende "Re:", "AW:", "Fwd:" usw. */
export function baseSubject(subject: string): string {
  return subject.replace(/^\s*((re|aw|wg|fw|fwd)\s*:\s*)+/i, "").trim();
}

export function isFollowUpSubject(subject: string): boolean {
  return subject.trim() === "" || /^\s*(re|aw)\s*:/i.test(subject);
}

export interface ThreadParent {
  messageId: string;
  /** Betreff der ersten Mail im Verlauf */
  rootSubject: string;
  references: string[];
}

/** Header für eine Folge-Mail im selben Verlauf. */
export function threadHeaders(subject: string, parent: ThreadParent | null) {
  // Nur im Verlauf antworten, wenn der Betreff zur letzten Mail passt (sonst wäre es eine fremde Kampagne)
  const base = baseSubject(subject);
  const matches = !!parent && (base === "" || base.toLowerCase() === parent.rootSubject.toLowerCase());
  if (!isFollowUpSubject(subject) || !parent || !matches) {
    // Ohne vorherige Mail kein vorgetäuschtes "Re:" (wirkt unseriös und triggert Spamfilter)
    const s = baseSubject(subject) || "(kein Betreff)";
    return { subject: s, rootSubject: baseSubject(s), inReplyTo: undefined, references: undefined as string[] | undefined };
  }
  return {
    subject: `Re: ${parent.rootSubject}`,
    rootSubject: parent.rootSubject,
    inReplyTo: parent.messageId,
    references: [...parent.references, parent.messageId].slice(-10),
  };
}

export function isValidEmail(s: string): boolean {
  return /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[a-z]{2,}$/i.test(s.trim());
}
