/** Ordner-Rollen und Aufbereitung von Mails für das Mailprogramm (ohne Netzwerk, gut testbar). */

export type Role = "inbox" | "drafts" | "sent" | "archive" | "junk" | "trash" | "other";

export interface RawFolder {
  path: string;
  name: string;
  specialUse?: string;
  flags?: Set<string> | string[];
  delimiter?: string;
  listed?: boolean;
}

const BY_USE: Record<string, Role> = {
  "\\Inbox": "inbox", "\\Drafts": "drafts", "\\Sent": "sent", "\\Archive": "archive", "\\Junk": "junk", "\\Trash": "trash",
};
const BY_NAME: [RegExp, Role][] = [
  [/^inbox$|^posteingang$/i, "inbox"],
  [/^(drafts?|entw(ü|ue?)rfe?)$/i, "drafts"],
  [/^(sent( items| messages| mail)?|gesendet(e)?( elemente| objekte)?)$/i, "sent"],
  [/^(archive?|archiv)$/i, "archive"],
  [/^(junk( e-?mail)?|spam|bulk mail)$/i, "junk"],
  [/^(trash|deleted( items| messages)?|papierkorb|gel(ö|oe)schte( elemente| objekte)?)$/i, "trash"],
];

export function roleOf(f: Pick<RawFolder, "path" | "name" | "specialUse">): Role {
  if (f.path.toUpperCase() === "INBOX") return "inbox";
  if (f.specialUse && BY_USE[f.specialUse]) return BY_USE[f.specialUse];
  const leaf = f.name.split(/[./]/).pop() ?? f.name;
  return BY_NAME.find(([re]) => re.test(leaf))?.[1] ?? "other";
}

const ROLE_LABEL: Record<Role, string> = {
  inbox: "Posteingang", drafts: "Entwürfe", sent: "Gesendet", archive: "Archiv", junk: "Spam", trash: "Papierkorb", other: "",
};
const ORDER: Role[] = ["inbox", "drafts", "sent", "archive", "junk", "trash", "other"];

/** Sortiert wie im Mailprogramm: Posteingang, Entwürfe, Gesendet, Archiv, Spam, Papierkorb, dann eigene Ordner nach Pfad (Unterordner direkt unter ihrem Ordner). */
export function sortFolders<T extends { role: Role; label: string; path?: string }>(list: T[]): T[] {
  const roleFolders = list.filter((f) => f.role !== "other" && f.path);
  // Unterordner eines Sonderordners (z. B. INBOX/Def) stehen direkt unter diesem Ordner.
  const parentOf = (f: T): T | undefined => {
    if (f.role !== "other" || !f.path) return undefined;
    const q = f.path.toUpperCase();
    return roleFolders.find((r) => { const p = r.path!.toUpperCase(); return q.startsWith(p + "/") || q.startsWith(p + "."); });
  };
  const key = (f: T): [number, string, string] => {
    const par = parentOf(f);
    if (par) return [ORDER.indexOf(par.role), par.label, "1" + (f.path ?? f.label)];
    return [ORDER.indexOf(f.role), f.role === "other" ? "" : f.label, "0" + (f.path ?? f.label)];
  };
  return [...list].sort((a, b) => {
    const x = key(a), y = key(b);
    return x[0] - y[0] || x[1].localeCompare(y[1], "de") || x[2].localeCompare(y[2], "de", { numeric: true });
  });
}

/**
 * Manche Anbieter haben jede Sonderrolle doppelt (z. B. GMX: "Gelöscht" und "Trash").
 * Es gilt der Ordner mit den meisten Mails (bei Gleichstand der mit Sonderkennzeichen); die anderen werden normale Ordner.
 */
export function dedupeRoles<T extends { role: Role; label: string; path: string; total: number; special?: boolean }>(list: T[]): T[] {
  const best = new Map<Role, T>();
  for (const f of list) {
    if (f.role === "other") continue;
    const cur = best.get(f.role);
    if (!cur || f.total > cur.total || (f.total === cur.total && f.special && !cur.special)) best.set(f.role, f);
  }
  return list.map((f) => (f.role !== "other" && best.get(f.role) !== f && f.path.toUpperCase() !== "INBOX" ? { ...f, role: "other" as Role, label: f.path } : f));
}

export function labelOf(f: Pick<RawFolder, "path" | "name" | "specialUse">): string {
  const r = roleOf(f);
  return ROLE_LABEL[r] || f.name;
}

/** Erster Ordner mit der Rolle (z. B. Papierkorb zum Verschieben). */
export function findRole<T extends { role: Role }>(list: T[], role: Role): T | undefined {
  return list.find((f) => f.role === role);
}

export interface Addr { name: string; address: string }
export const fmtAddr = (a: Addr) => (a.name ? `${a.name} <${a.address}>` : a.address);

/** Dateinamen für Downloads und Kopfzeilen entschärfen. */
export function safeFilename(n: string | undefined, fallback = "anhang"): string {
  const s = (n ?? "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").replace(/^\.+/, "").trim().slice(0, 150);
  return s || fallback;
}

/**
 * Macht aus einer Mail-HTML-Seite ein sicheres Dokument für ein Sandbox-Frame:
 * keine Skripte, keine fremden Inhalte (Bilder nur auf Wunsch), cid-Bilder sind schon als data: eingebettet.
 */
export function wrapMailHtml(html: string, allowRemote: boolean): string {
  const clean = html
    .replace(/<(script|iframe|object|embed|applet|form)\b[\s\S]*?(<\/\1\s*>|$)/gi, "")
    .replace(/<\/?(script|iframe|object|embed|applet|form|meta|base|link)\b[^>]*>/gi, "")
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src|action|formaction|xlink:href)\s*=\s*(["']?)\s*(javascript|vbscript):[^"'>\s]*\2/gi, "$1=$2#$2");
  const img = allowRemote ? "img-src data: https: http:" : "img-src data:";
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; ${img}; style-src 'unsafe-inline'; font-src data:"><base target="_blank"><style>body{margin:0;padding:14px 18px;font:14px/1.5 Segoe UI,Arial,sans-serif;color:#222;word-wrap:break-word}img{max-width:100%;height:auto}table{max-width:100%}td,th,pre{overflow-wrap:anywhere}pre{white-space:pre-wrap}@media(max-width:700px){table{width:100%!important;table-layout:fixed}}a{color:#0b57d0}blockquote{border-left:3px solid #ccc;margin:8px 0;padding-left:10px;color:#555}</style></head><body><div id="w">${clean}</div></body></html>`;
}

export function hasRemoteContent(html: string): boolean {
  return /(src|background)\s*=\s*["']?\s*https?:|url\(\s*["']?https?:/i.test(html);
}

/** Text einer Mail als HTML, wenn sie keine HTML-Fassung hat (Links erkennbar, Zitate eingerückt). */
export function textToSafeHtml(text: string): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return esc(text)
    .replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)'"])/g, '<a href="$1">$1</a>')
    .replace(/\r?\n/g, "<br>");
}

/** Betreff für Antwort/Weiterleitung, ohne "Re: Re:". */
export function prefixSubject(subject: string, kind: "reply" | "forward"): string {
  const base = subject.replace(/^\s*((re|aw|antw|wg|fw|fwd)\s*(\[\d+\])?\s*:\s*)+/i, "").trim();
  return `${kind === "reply" ? "AW" : "WG"}: ${base}`;
}

/** Zitat unter einer Antwort oder Weiterleitung. */
export function quoteBlock(from: string, date: Date | null, text: string, kind: "reply" | "forward"): string {
  const when = date ? date.toLocaleString("de-DE", { dateStyle: "long", timeStyle: "short" }) : "";
  if (kind === "forward") return `\n\n---------- Weitergeleitete Nachricht ----------\nVon: ${from}\nDatum: ${when}\n\n${text}`;
  return `\n\nAm ${when} schrieb ${from}:\n${text.split(/\r?\n/).map((l) => `> ${l}`).join("\n")}`;
}
