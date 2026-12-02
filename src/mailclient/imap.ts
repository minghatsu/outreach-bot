/** Direkter Zugriff auf die Postfächer (IMAP/SMTP) für das Mailprogramm: Ordner, Liste, Lesen, Verschieben, Senden. */
import type { ImapFlow } from "imapflow";
import { simpleParser, type AddressObject, type ParsedMail } from "mailparser";
import MailComposer from "nodemailer/lib/mail-composer";
import { formatFrom, loadAccounts, type MailAccount } from "../email/accounts.ts";
import { getTransport, imapClient } from "../email.ts";
import { dedupeRoles, findRole, fmtAddr, labelOf, roleOf, safeFilename, sortFolders, type Addr, type Role } from "./folders.ts";

export interface FolderInfo { special?: boolean; path: string; label: string; role: Role; unseen: number; total: number; depth: number }
export interface ListItem {
  uid: number; from: Addr; to: Addr[]; subject: string; date: string | null;
  seen: boolean; flagged: boolean; answered: boolean; attachments: boolean; size: number;
  /** Erste Zeilen des Mailtexts für die Liste (leer, wenn nicht lesbar) */
  preview?: string;
}
export interface AttachmentInfo { idx: number; filename: string; contentType: string; size: number; inline: boolean }
export interface FullMessage extends Omit<ListItem, "attachments" | "size" | "preview"> {
  cc: Addr[]; replyTo: Addr[]; messageId: string; inReplyTo: string; references: string[];
  text: string; html: string; attachments: AttachmentInfo[];
}

type Factory = (a: MailAccount) => ImapFlow;
let factory: Factory = imapClient;
/** Nur für Tests. */
export function __setImapFactory(f: Factory | null) { factory = f ?? imapClient; sessions.forEach((s) => s.close()); sessions.clear(); }

// ---- Verbindungen: pro Postfach eine, nacheinander benutzt, nach 60 s Ruhe geschlossen ----
class Session {
  private client: ImapFlow | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private timer: NodeJS.Timeout | null = null;
  constructor(private account: MailAccount) {}
  close() {
    if (this.timer) clearTimeout(this.timer);
    const c = this.client;
    this.client = null;
    c?.logout().catch(() => c.close());
  }
  run<T>(fn: (c: ImapFlow) => Promise<T>): Promise<T> {
    const job = this.chain.then(async () => {
      if (this.timer) clearTimeout(this.timer);
      try {
        if (!this.client || !this.client.usable) {
          this.client = factory(this.account);
          this.client.on("error", () => { this.client = null; });
          await this.client.connect();
        }
        return await fn(this.client);
      } catch (e) {
        this.close();
        throw e;
      } finally {
        this.timer = setTimeout(() => this.close(), 60_000);
        this.timer.unref();
      }
    });
    this.chain = job.catch(() => {});
    return job;
  }
}
const sessions = new Map<string, Session>();
export function accountByUser(user: string): MailAccount {
  const a = loadAccounts().find((x) => x.user === String(user).trim().toLowerCase());
  if (!a) throw new Error("Dieses Postfach gibt es nicht mehr. Bitte wähle ein anderes unter Einstellungen → E-Mail-Postfächer.");
  return a;
}
const session = (a: MailAccount) => {
  let s = sessions.get(a.user);
  if (!s) sessions.set(a.user, (s = new Session(a)));
  return s;
};
export const closeAll = () => { sessions.forEach((s) => s.close()); sessions.clear(); };

const addrs = (a: AddressObject | AddressObject[] | undefined): Addr[] =>
  (Array.isArray(a) ? a : a ? [a] : []).flatMap((x) => x.value ?? []).filter((x) => x.address).map((x) => ({ name: x.name ?? "", address: x.address! }));
const envAddrs = (l: { name?: string; address?: string }[] | undefined): Addr[] =>
  (l ?? []).filter((x) => x.address).map((x) => ({ name: x.name ?? "", address: x.address! }));

/** Ungelesene Mails im Posteingang (für die Reiter-Anzeige). */
export async function inboxUnseen(a: MailAccount): Promise<number> {
  return session(a).run(async (c) => Number((await c.status("INBOX", { unseen: true })).unseen ?? 0));
}

export async function listFolders(a: MailAccount): Promise<FolderInfo[]> {
  return session(a).run(async (c) => {
    const raw = await c.list();
    const out: FolderInfo[] = [];
    for (const f of raw) {
      if (f.flags?.has("\\Noselect") || f.flags?.has("\\NonExistent")) continue;
      let unseen = 0, total = 0;
      try {
        const st = await c.status(f.path, { messages: true, unseen: true });
        unseen = st.unseen ?? 0; total = st.messages ?? 0;
      } catch { /* Ordner nicht lesbar */ }
      out.push({ special: !!f.specialUse, path: f.path, label: labelOf(f), role: roleOf(f), unseen, total, depth: roleOf(f) === "other" ? Math.max(0, f.path.split(f.delimiter || "/").length - 1) : 0 });
    }
    return sortFolders(dedupeRoles(out));
  });
}

/** Kurzvorschau aus dem Anfang einer Mail; Fehler (abgeschnittene Teile, fremde Zeichensätze) ergeben einfach keine Vorschau */
async function previewOf(src?: Buffer): Promise<string> {
  if (!src) return "";
  try {
    const p = await simpleParser(src);
    const t = (p.text || "").replace(/^>.*$/gm, " ").replace(/https?:\/\/\S+/g, " ").replace(/\s+/g, " ").trim();
    return t.slice(0, 160);
  } catch { return ""; }
}

export interface ListQuery { folder: string; q?: string; unread?: boolean; flagged?: boolean; page?: number; pageSize?: number }
export async function listMessages(a: MailAccount, query: ListQuery): Promise<{ total: number; items: ListItem[] }> {
  const size = Math.min(200, Math.max(1, query.pageSize ?? 50));
  const page = Math.max(0, query.page ?? 0);
  return session(a).run(async (c) => {
    const lock = await c.getMailboxLock(query.folder, { readOnly: true });
    try {
      const fields = { uid: true, flags: true, envelope: true, size: true, bodyStructure: true, source: { start: 0, maxLength: 8192 } } as const;
      const items: ListItem[] = [];
      const push = (m: { uid: number; flags?: Set<string>; envelope?: { subject?: string; date?: Date; from?: { name?: string; address?: string }[]; to?: { name?: string; address?: string }[] }; size?: number; bodyStructure?: unknown; source?: Buffer }) => {
        if (m.source) sources.set(m.uid, m.source);
        items.push({
          uid: m.uid,
          from: envAddrs(m.envelope?.from)[0] ?? { name: "", address: "" },
          to: envAddrs(m.envelope?.to),
          subject: m.envelope?.subject ?? "",
          date: m.envelope?.date ? new Date(m.envelope.date).toISOString() : null,
          seen: !!m.flags?.has("\\Seen"), flagged: !!m.flags?.has("\\Flagged"), answered: !!m.flags?.has("\\Answered"),
          attachments: hasAttachment(m.bodyStructure), size: m.size ?? 0,
        });
      };
      const sources = new Map<number, Buffer>();
      const needSearch = !!(query.q?.trim() || query.unread || query.flagged);
      let total: number;
      if (!needSearch) {
        const exists = (c.mailbox && typeof c.mailbox === "object" ? c.mailbox.exists : 0) ?? 0;
        total = exists;
        const hi = exists - page * size, lo = Math.max(1, hi - size + 1);
        if (hi >= 1) for await (const m of c.fetch(`${lo}:${hi}`, fields)) push(m);
      } else {
        const crit: Record<string, unknown> = {};
        const q = query.q?.trim();
        if (q) crit.or = [{ subject: q }, { from: q }, { to: q }, { body: q }];
        if (query.unread) crit.seen = false;
        if (query.flagged) crit.flagged = true;
        const found = ((await c.search(crit, { uid: true })) || []) as number[];
        found.sort((x, y) => y - x);
        total = found.length;
        const slice = found.slice(page * size, page * size + size);
        if (slice.length) for await (const m of c.fetch(slice, fields, { uid: true })) push(m);
      }
      for (const it of items) it.preview = await previewOf(sources.get(it.uid));
      items.sort((x, y) => y.uid - x.uid);
      return { total, items };
    } finally {
      lock.release();
    }
  });
}

function hasAttachment(bs: unknown): boolean {
  const n = bs as { disposition?: string; childNodes?: unknown[]; type?: string } | undefined;
  if (!n) return false;
  if (n.disposition === "attachment") return true;
  return (n.childNodes ?? []).some(hasAttachment);
}

async function fetchSource(c: ImapFlow, folder: string, uid: number, markSeen: boolean): Promise<{ source: Buffer; flags: Set<string> }> {
  const lock = await c.getMailboxLock(folder);
  try {
    const m = await c.fetchOne(String(uid), { source: true, flags: true }, { uid: true });
    if (!m || !m.source) throw new Error("Diese Mail ist nicht mehr da, vielleicht wurde sie schon verschoben. Bitte lade das Postfach neu.");
    if (markSeen && !m.flags?.has("\\Seen")) await c.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true });
    return { source: m.source, flags: m.flags ?? new Set() };
  } finally {
    lock.release();
  }
}

const INLINE_LIMIT = 3_000_000;
export async function parseFull(source: Buffer, flags: Set<string>, uid: number, opts: { inlineImages?: boolean } = {}): Promise<FullMessage> {
  const p: ParsedMail = await simpleParser(source);
  let html = typeof p.html === "string" ? p.html : "";
  const atts: AttachmentInfo[] = [];
  p.attachments.forEach((at, idx) => {
    const inline = !!at.cid && at.contentDisposition !== "attachment";
    atts.push({ idx, filename: safeFilename(at.filename, at.contentType?.split("/")[1] ?? "anhang"), contentType: at.contentType, size: at.size ?? at.content?.length ?? 0, inline });
    if (opts.inlineImages !== false && at.cid && html && /^image\//.test(at.contentType) && at.content.length <= INLINE_LIMIT) {
      const cid = at.cid.replace(/^<|>$/g, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      html = html.replace(new RegExp(`cid:${cid}`, "gi"), `data:${at.contentType.replace(/[^\w/.+-]/g, "")};base64,${at.content.toString("base64")}`);
    }
  });
  const from = addrs(p.from)[0] ?? { name: "", address: "" };
  return {
    uid, from, to: addrs(p.to), cc: addrs(p.cc), replyTo: addrs(p.replyTo),
    subject: p.subject ?? "", date: p.date ? p.date.toISOString() : null,
    seen: flags.has("\\Seen"), flagged: flags.has("\\Flagged"), answered: flags.has("\\Answered"),
    messageId: p.messageId ?? "", inReplyTo: typeof p.inReplyTo === "string" ? p.inReplyTo : "",
    references: Array.isArray(p.references) ? p.references : p.references ? [p.references] : [],
    text: p.text ?? "", html, attachments: atts,
  };
}

export async function getMessage(a: MailAccount, folder: string, uid: number): Promise<FullMessage> {
  const { source, flags } = await session(a).run((c) => fetchSource(c, folder, uid, true));
  const m = await parseFull(source, flags, uid);
  m.seen = true;
  return m;
}

export async function getAttachment(a: MailAccount, folder: string, uid: number, idx: number) {
  const { source } = await session(a).run((c) => fetchSource(c, folder, uid, false));
  const p = await simpleParser(source);
  const at = p.attachments[idx];
  if (!at) throw new Error("Dieser Anhang ist nicht mehr da. Bitte lade die Mail neu.");
  return { filename: safeFilename(at.filename), contentType: at.contentType, content: at.content };
}

export async function setFlags(a: MailAccount, folder: string, uids: number[], add: string[], remove: string[]): Promise<void> {
  const ok = /^\\(Seen|Flagged|Answered)$/;
  if (![...add, ...remove].every((f) => ok.test(f))) throw new Error("Diese Markierung gibt es nicht. Bitte wähle eine aus dem Menü.");
  await session(a).run(async (c) => {
    const lock = await c.getMailboxLock(folder);
    try {
      const set = uids.join(",");
      if (add.length) await c.messageFlagsAdd(set, add, { uid: true });
      if (remove.length) await c.messageFlagsRemove(set, remove, { uid: true });
    } finally {
      lock.release();
    }
  });
}

/** Verschiebt in einen Ordner der Rolle (trash, junk, archive, inbox) oder in einen Pfad; im Papierkorb endgültig löschen. */
export async function moveMessages(a: MailAccount, folder: string, uids: number[], target: Role | string): Promise<string> {
  const folders = await listFolders(a);
  const here = folders.find((f) => f.path === folder);
  const dest = (["inbox", "trash", "junk", "archive"] as string[]).includes(target)
    ? findRole(folders, target as Role)
    : folders.find((f) => f.path === target);
  return session(a).run(async (c) => {
    const lock = await c.getMailboxLock(folder);
    try {
      const set = uids.join(",");
      if (target === "trash" && here?.role === "trash") {
        await c.messageDelete(set, { uid: true });
        return "gelöscht";
      }
      if (!dest) throw new Error("Der Ordner, in den die Mail soll, wurde nicht gefunden. Bitte wähle einen anderen Ordner.");
      await c.messageMove(set, dest.path, { uid: true });
      return dest.label;
    } finally {
      lock.release();
    }
  });
}

export async function emptyFolder(a: MailAccount, folder: string): Promise<void> {
  const f = (await listFolders(a)).find((x) => x.path === folder);
  if (!f || (f.role !== "trash" && f.role !== "junk")) throw new Error("Leeren geht nur bei Papierkorb und Spam. Bitte wähle einen dieser Ordner.");
  await session(a).run(async (c) => {
    const lock = await c.getMailboxLock(folder);
    try { await c.messageDelete("1:*"); } finally { lock.release(); }
  });
}

export async function createFolder(a: MailAccount, name: string): Promise<void> {
  const n = name.trim();
  if (!n || /[\\*%]/.test(n) || n.length > 80) throw new Error("Dieser Ordnername geht nicht. Bitte nimm Buchstaben und Zahlen.");
  await session(a).run(async (c) => { await c.mailboxCreate(n); });
}

export interface OutMail {
  to: string[]; cc?: string[]; bcc?: string[]; subject: string; text: string;
  inReplyTo?: string; references?: string[];
  attachments?: { filename: string; content: Buffer; contentType?: string }[];
  receipt?: boolean;
}
const MAX_ATT = 20 * 1024 * 1024;
const MAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

/** Adressen aus einem Eingabefeld ("a@b.de, Name <c@d.de>") */
export function parseRecipients(s: string | string[] | undefined): string[] {
  const parts = (Array.isArray(s) ? s.join(",") : s ?? "").split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);
  return parts.map((p) => {
    const m = p.match(/<([^>]+)>/);
    const addr = (m ? m[1] : p).trim();
    if (!MAIL.test(addr)) throw new Error(`Die Adresse „${p}“ sieht nicht richtig aus. Bitte prüfe sie noch einmal.`);
    return m ? p : addr;
  });
}

function compose(a: MailAccount, m: OutMail) {
  const total = (m.attachments ?? []).reduce((n, x) => n + x.content.length, 0);
  if (total > MAX_ATT) throw new Error("Die Anhänge sind zusammen größer als 20 MB. Bitte wähle kleinere Dateien oder sende sie in zwei Mails.");
  return new MailComposer({
    from: formatFrom(a), to: m.to, cc: m.cc, bcc: m.bcc, subject: m.subject, text: m.text,
    inReplyTo: m.inReplyTo, references: m.references, attachments: m.attachments,
    headers: m.receipt ? { "Disposition-Notification-To": formatFrom(a) } : undefined,
  });
}

async function appendTo(a: MailAccount, role: Role, raw: Buffer, flags: string[]) {
  const folders = await listFolders(a);
  const f = findRole(folders, role);
  if (!f) return false;
  await session(a).run(async (c) => { await c.append(f.path, raw, flags); });
  return true;
}

export const envelopeOf = (m: Pick<OutMail, "to" | "cc" | "bcc">) =>
  [...m.to, ...(m.cc ?? []), ...(m.bcc ?? [])].map((x) => (x.match(/<([^>]+)>/)?.[1] ?? x).trim());

/** Baut die fertige Nachricht (Bcc steht nur im Umschlag, nicht im Kopf). */
export async function buildRaw(a: MailAccount, m: OutMail): Promise<Buffer> {
  if (envelopeOf(m).length === 0) throw new Error("Bitte trage einen Empfänger ein.");
  return compose(a, m).compile().build();
}

/** Schickt eine fertige Nachricht ab und legt eine Kopie in Gesendet. */
export async function deliverRaw(a: MailAccount, raw: Buffer, to: string[]): Promise<{ savedCopy: boolean }> {
  await (getTransport(a) as unknown as { sendMail: (o: unknown) => Promise<unknown> }).sendMail({ envelope: { from: a.user, to }, raw });
  let savedCopy = false;
  try { savedCopy = await appendTo(a, "sent", raw, ["\\Seen"]); } catch { /* Kopie ist nur Zugabe */ }
  return { savedCopy };
}

export async function sendMail(a: MailAccount, m: OutMail): Promise<{ savedCopy: boolean }> {
  return deliverRaw(a, await buildRaw(a, m), envelopeOf(m));
}

export async function saveDraft(a: MailAccount, m: OutMail): Promise<boolean> {
  const raw = await compose(a, { ...m, to: m.to }).compile().build();
  return appendTo(a, "drafts", raw, ["\\Draft", "\\Seen"]);
}

export const describeAddr = fmtAddr;
