/**
 * Importiert alle E-Mails (Posteingang und Gesendet) aus allen IONOS-Postfächern in die Inbox
 * und schickt Antworten aus der Inbox im selben Verlauf.
 */
import { ImapFlow } from "imapflow";
import { blockReasonForEmail } from "../blocklist/store.ts";
import nodemailer from "nodemailer";
import { simpleParser, type ParsedMail, type AddressObject } from "mailparser";
import { randomBytes } from "node:crypto";
import { loadAccounts, formatFrom, type MailAccount } from "../email/accounts.ts";
import { MAIN_ACCOUNT } from "../scope.ts";
import * as store from "./store.ts";

const LOOKBACK_DAYS = () => Math.max(1, Number(process.env.INBOX_EMAIL_DAYS ?? 90));
const MAX_PER_FOLDER = 300;

const addrList = (a: AddressObject | AddressObject[] | undefined) =>
  (Array.isArray(a) ? a : a ? [a] : []).flatMap((x) => x.value ?? []);

/** Zitierte Originalmail unter einer Antwort abschneiden, damit der Verlauf lesbar bleibt. */
export function stripQuoted(text: string): string {
  const out: string[] = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*>/.test(line)) break;
    // "Am 28.11.2026 um 10:00 schrieb X:" (auch über zwei Zeilen umbrochen)
    if (/^\s*(am|on)\s.+\b(schrieb|wrote)\b.*:\s*$/i.test(line)) break;
    if (/^\s*(am|on)\s/i.test(line) && /\b(schrieb|wrote)\b.*:\s*$/i.test(lines[i + 1] ?? "")) break;
    if (/^\s*-{2,}\s*(original|ursprüngliche)/i.test(line)) break;
    if (/^\s*(von|from):\s.+/i.test(line) && /^\s*(gesendet|sent|datum|date):/i.test(lines[i + 1] ?? "")) break;
    out.push(line);
  }
  const s = out.join("\n").trim();
  return s || text.trim();
}

function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function isBulk(p: Pick<ParsedMail, "headers">, from: string): boolean {
  const h = p.headers;
  const prec = String(h.get("precedence") ?? "").toLowerCase();
  return (
    h.has("list-unsubscribe") ||
    h.has("list-id") ||
    ["bulk", "list", "junk"].includes(prec) ||
    /^(no-?reply|newsletter|news|marketing|info@.*mailing)/i.test(from)
  );
}

const normSubject = (s: string) => s.replace(/^\s*((re|aw|antw|wg|fw|fwd)\s*(\[\d+\])?\s*:\s*)+/i, "").trim();

/**
 * Wertet eine Mail aus und legt sie in der passenden Unterhaltung ab.
 * Gibt die Richtung zurück, oder null wenn sie übersprungen wurde (schon da, keine Gegenseite).
 */
export async function importEmail(
  source: Buffer,
  ctx: { account: string; ownAddresses: string[]; fallbackKey: string; historic?: boolean },
): Promise<store.Direction | null> {
  const p = await simpleParser(source);
  const own = new Set(ctx.ownAddresses.map((a) => a.toLowerCase()));
  const from = addrList(p.from)[0];
  const fromAddr = from?.address?.toLowerCase() ?? "";
  const direction: store.Direction = own.has(fromAddr) ? "out" : "in";
  const counterpart =
    direction === "in"
      ? from
      : [...addrList(p.to), ...addrList(p.cc)].find((x) => x.address && !own.has(x.address.toLowerCase()));
  const cAddr = counterpart?.address?.toLowerCase();
  if (!cAddr) return null;

  const messageId = p.messageId?.trim() || null;
  const externalId = `mail:${messageId ?? store.sha(`${ctx.account}/${ctx.fallbackKey}`)}`;
  const refs = (Array.isArray(p.references) ? p.references : p.references ? [p.references] : []).map((r) => r.trim());
  const related = [...(p.inReplyTo ? [p.inReplyTo.trim()] : []), ...refs.slice().reverse()];

  // Postfächer gehören allen; die Mail kommt in das Konto des passenden Kontakts, sonst ins Hauptkonto
  const contactRow = store.contactRowByEmail(cAddr);
  const contactId = contactRow?.id ?? null;
  let conv = store.conversationOfMessageIds(related);
  if (!conv) {
    const key = `email:${refs[0] ?? p.inReplyTo?.trim() ?? messageId ?? store.sha(`${cAddr}|${normSubject(p.subject ?? "")}`)}`;
    conv = store.createConversation({
      channel: "email",
      threadKey: key,
      contactId,
      account: ctx.account,
      accountId: contactRow?.account_id ?? MAIN_ACCOUNT,
      name: counterpart?.name || cAddr,
      address: cAddr,
      subject: normSubject(p.subject ?? ""),
      bulk: direction === "in" && isBulk(p, fromAddr),
    });
  }
  if (contactId && !conv.contact_id) {
    // Der Kontakt ist jetzt bekannt: die Unterhaltung wandert zu seinem Konto (vorher lag sie im Hauptkonto)
    store.updateConversation(conv.id, { contact_id: contactId, account_id: contactRow!.account_id });
  }
  if (counterpart?.name && conv.counterpart_name === conv.counterpart_address) {
    store.updateConversation(conv.id, { counterpart_name: counterpart.name });
  }

  const raw = p.text?.trim() || (typeof p.html === "string" ? htmlToText(p.html) : "");
  const isNew = store.addMessage(conv.id, {
    externalId,
    direction,
    senderName: from?.name || fromAddr,
    senderAddress: fromAddr,
    subject: p.subject ?? "",
    body: stripQuoted(raw),
    messageId,
    at: p.date ?? new Date(),
    historic: ctx.historic,
  });
  return isNew ? direction : null;
}

let imapFactory = (a: MailAccount) => new ImapFlow({ host: a.imapHost, port: a.imapPort, secure: true, auth: { user: a.login || a.user, pass: a.pass }, logger: false });
const imap = (a: MailAccount) => imapFactory(a);
/** Nur für Tests: simuliertes Postfach statt echter Verbindung. */
export function __setSyncImapFactory(f: ((a: MailAccount) => ImapFlow) | null) {
  readStateLast.clear();
  imapFactory = f ?? ((a) => new ImapFlow({ host: a.imapHost, port: a.imapPort, secure: true, auth: { user: a.login || a.user, pass: a.pass }, logger: false }));
}

const SENT_NAMES = ["Gesendete Objekte", "Gesendete Elemente", "Gesendet", "Sent", "Sent Items", "INBOX.Sent"];

async function foldersOf(client: ImapFlow): Promise<string[]> {
  const list = await client.list();
  const sent =
    list.find((m) => m.specialUse === "\\Sent")?.path ??
    list.find((m) => SENT_NAMES.some((n) => n.toLowerCase() === m.path.toLowerCase() || n.toLowerCase() === m.name.toLowerCase()))?.path;
  const extra = (process.env.EMAIL_IMAP_FOLDERS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((f) => f && f.toUpperCase() !== "INBOX" && list.some((m) => m.path === f));
  return ["INBOX", ...(sent ? [sent] : []), ...extra];
}

const readStateChain = new Map<string, Promise<void>>();
const readStateLast = new Map<string, number>();
const SHARE_MS = 60_000;

/**
 * Holt die ungelesenen Mails des Posteingangs und gleicht damit die Zahl der Unterhaltungen ab (Fehler: nichts ändern).
 * Je Postfach läuft immer nur ein Abgleich; weitere warten dahinter.
 */
export function syncReadState(a: MailAccount, raise = false): Promise<void> {
  const p = (readStateChain.get(a.user) ?? Promise.resolve()).then(() => syncReadStateNow(a, raise));
  readStateChain.set(a.user, p);
  readStateLast.set(a.user, Date.now());
  void p.finally(() => { if (readStateChain.get(a.user) === p) readStateChain.delete(a.user); });
  return p;
}

/**
 * Wartet auf den laufenden Abgleich des Postfachs. Gab es in den letzten 60 s schon einen, wird er mitbenutzt
 * (schont das Postfach: GMX und IONOS sperren bei zu vielen Verbindungen), sonst startet ein neuer.
 */
export const readStateFresh = (a: MailAccount): Promise<void> => {
  const running = readStateChain.get(a.user);
  if (running) return running;
  if (Date.now() - (readStateLast.get(a.user) ?? 0) < SHARE_MS) return Promise.resolve();
  return syncReadState(a);
};

async function syncReadStateNow(a: MailAccount, raise: boolean): Promise<void> {
  const client = imap(a);
  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX", { readOnly: true });
    try {
      const uids = (await client.search({ seen: false }, { uid: true })) || [];
      store.setImapUnseen(a.user, uids.length);
      if (uids.length > 500) return;
      const ids = new Set<string>();
      if (uids.length) for await (const m of client.fetch(uids, { envelope: true }, { uid: true })) if (m.envelope?.messageId) ids.add(m.envelope.messageId.trim());
      if (uids.length && !ids.size) return;
      store.reconcileEmailUnread(a.user, ids, raise);
    } finally {
      lock.release();
    }
  } catch { /* Postfach gerade nicht erreichbar: Zahlen bleiben */ }
  finally { await client.logout().catch(() => {}); }
}

/** Ein Durchlauf über alle Postfächer. Fehler eines Postfachs stoppen die anderen nicht. */
export async function syncEmail(): Promise<{ imported: number; errors: string[] }> {
  const accounts = loadAccounts();
  if (!accounts.length) return { imported: 0, errors: [] };
  const own = accounts.map((a) => a.user);
  let imported = 0;
  const errors: string[] = [];

  for (const a of accounts) {
    const client = imap(a);
    try {
      await client.connect();
    } catch (e) {
      errors.push(`${a.user}: ${(e as Error).message}`);
      continue;
    }
    try {
      for (const folder of await foldersOf(client)) {
        let lock;
        try {
          lock = await client.getMailboxLock(folder, { readOnly: true });
        } catch {
          continue;
        }
        try {
          const box = client.mailbox && typeof client.mailbox === "object" ? client.mailbox : null;
          const validity = String(box?.uidValidity ?? "0");
          const ckey = `${a.user}/${folder}`;
          const cur = store.folderCursor(ckey);
          let uids: number[];
          if (cur && cur.validity === validity) {
            uids = ((await client.search({ uid: `${cur.lastUid + 1}:*` }, { uid: true })) || []).filter((u) => u > cur.lastUid);
          } else {
            const since = new Date(Date.now() - LOOKBACK_DAYS() * 86400_000);
            uids = (await client.search({ since }, { uid: true })) || [];
          }
          uids.sort((x, y) => x - y);
          const batch = uids.slice(0, MAX_PER_FOLDER);
          let last = cur && cur.validity === validity ? cur.lastUid : 0;
          // erster Abruf eines Ordners: alte Mails nicht als ungelesen markieren
          const historic = !(cur && cur.validity === validity);
          for (const uid of batch) {
            let msg;
            try {
              msg = await client.fetchOne(String(uid), { uid: true, source: true }, { uid: true });
            } catch (e) {
              // Abruf fehlgeschlagen (Netz, Zeitüberschreitung): hier aufhören, nächster Lauf versucht es erneut
              errors.push(`${ckey} UID ${uid}: ${(e as Error).message}`);
              break;
            }
            try {
              if (msg && msg.source) {
                const r = await importEmail(msg.source, { account: a.user, ownAddresses: own, fallbackKey: `${folder}/${validity}/${uid}`, historic });
                if (r) imported++;
              }
            } catch (e) {
              // nicht lesbare Mail: überspringen, sonst bliebe der Ordner dauerhaft hängen
              errors.push(`${ckey} UID ${uid}: ${(e as Error).message}`);
            }
            last = Math.max(last, uid);
          }
          // Ohne neue Mails trotzdem den Stand merken, damit der nächste Lauf nur Neues holt
          if (!batch.length && !(cur && cur.validity === validity)) last = Number(box?.uidNext ?? 1) - 1;
          store.setFolderCursor(ckey, { validity, lastUid: last });
        } finally {
          lock.release();
        }
      }
    } catch (e) {
      errors.push(`${a.user}: ${(e as Error).message}`);
    } finally {
      await client.logout().catch(() => {});
    }
    await syncReadState(a);
  }
  return { imported, errors };
}

// ---- Antworten aus der Inbox ----

type Transport = Pick<ReturnType<typeof nodemailer.createTransport>, "sendMail">;
let transportFactory: (a: MailAccount) => Transport = (a) =>
  nodemailer.createTransport({
    host: a.smtpHost,
    port: a.smtpPort,
    secure: a.smtpPort === 465,
    requireTLS: a.smtpPort === 587,
    auth: { user: a.login || a.user, pass: a.pass },
  });

/** Nur für Tests. */
export function __setReplyTransport(f: ((a: MailAccount) => Transport) | null) {
  if (f) transportFactory = f;
}

/** Persönliche Antwort im selben Verlauf (ohne Kampagnen-Footer). */
export async function replyByEmail(conv: store.Conversation, text: string): Promise<void> {
  const accounts = loadAccounts();
  const account = accounts.find((a) => a.user === conv.account) ?? accounts[0];
  if (!account) throw new Error("Es ist noch kein E-Mail-Postfach eingerichtet. Bitte lege eines unter Einstellungen → E-Mail-Postfächer an.");
  if (!conv.counterpart_address) throw new Error("Für diese Person gibt es keine Adresse. Bitte öffne die Unterhaltung und ergänze sie.");
  const why = blockReasonForEmail(conv.counterpart_address);
  if (why) throw new Error(`Nicht gesendet: Die Person steht auf der Sperrliste (${why}). Bitte nimm sie unter Sperrlisten heraus, wenn das nicht stimmt.`);
  const msgs = store.messagesOf(conv.id);
  const ids = msgs.map((m) => m.message_id).filter((x): x is string => !!x);
  const lastIn = [...msgs].reverse().find((m) => m.direction === "in" && m.message_id) ?? [...msgs].reverse().find((m) => m.message_id);
  const subject = `Re: ${normSubject(conv.subject || lastIn?.subject || "")}`.trim();
  const domain = account.user.split("@")[1] ?? "localhost";
  const messageId = `<${Date.now().toString(36)}.${randomBytes(8).toString("hex")}@${domain}>`;
  await transportFactory(account).sendMail({
    from: formatFrom(account),
    to: conv.counterpart_address,
    subject,
    text,
    messageId,
    ...(lastIn?.message_id ? { inReplyTo: lastIn.message_id } : {}),
    ...(ids.length ? { references: ids.slice(-20) } : {}),
  });
  store.addMessage(conv.id, {
    externalId: `mail:${messageId}`,
    direction: "out",
    senderName: account.fromName || account.user,
    senderAddress: account.user,
    subject,
    body: text,
    messageId,
    at: new Date(),
  });
}


/**
 * E-Mail-Unterhaltung endgültig entfernen: alle zugehörigen Mails im Postfach in den Papierkorb
 * des Postfachs verschieben (dort noch wiederherstellbar) und die Unterhaltung hier löschen.
 * Schlägt das Verschieben fehl, bleibt hier alles unverändert.
 */
export async function trashEmailConversation(conv: store.Conversation): Promise<{ moved: number }> {
  if (conv.channel !== "email") throw new Error("Das geht nur bei E-Mail-Unterhaltungen.");
  const a = loadAccounts().find((x) => x.user === (conv.account ?? "").toLowerCase());
  if (!a) throw new Error("Das Postfach dieser Unterhaltung gibt es nicht mehr. Bitte lege es unter Einstellungen → E-Mail-Postfächer neu an.");
  const ids = [...new Set(store.messagesOf(conv.id).map((m) => m.message_id).filter((x): x is string => !!x))];
  let moved = 0;
  if (ids.length) {
    const client = imap(a);
    await client.connect();
    try {
      const list = await client.list();
      const trash =
        list.find((m) => m.specialUse === "\\Trash")?.path ??
        list.find((m) => ["Papierkorb", "Gelöschte Objekte", "Gelöschte Elemente", "Trash", "Deleted Items", "INBOX.Trash"].some((n) => n.toLowerCase() === m.path.toLowerCase() || n.toLowerCase() === m.name.toLowerCase()))?.path;
      if (!trash) throw new Error("Der Papierkorb dieses Postfachs wurde nicht gefunden. Bitte lösche die Mail direkt im Mail-Programm.");
      for (const folder of await foldersOf(client)) {
        const lock = await client.getMailboxLock(folder);
        try {
          for (const id of ids) {
            const uids = (await client.search({ header: { "message-id": id } }, { uid: true })) || [];
            if (uids.length) {
              await client.messageMove(uids, trash, { uid: true });
              moved += uids.length;
            }
          }
        } finally {
          lock.release();
        }
      }
    } finally {
      await client.logout().catch(() => {});
    }
  }
  store.deleteConversation(conv.id);
  return { moved };
}
