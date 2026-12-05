/** Attrappe eines IMAP-Postfachs für Tests und Oberflächen-Proben (keine echte Verbindung). */
import type { ImapFlow } from "imapflow";

export interface FakeMsg { uid: number; flags: Set<string>; raw: string; from: string; to: string; subject: string; date: Date; size: number }
export class FakeBox {
  folders = new Map<string, { special?: string; msgs: FakeMsg[] }>();
  appended: { folder: string; raw: string; flags: string[] }[] = [];
  nextUid = 100;
  constructor() {
    for (const [p, s] of [["INBOX", undefined], ["Drafts", "\\Drafts"], ["Sent", "\\Sent"], ["Junk", "\\Junk"], ["Trash", "\\Trash"], ["Archive", "\\Archive"]] as const) this.folders.set(p, { special: s, msgs: [] });
  }
  add(folder: string, o: { from: string; to?: string; subject: string; body: string; seen?: boolean; html?: string; attach?: boolean; date?: Date }) {
    const uid = this.nextUid++;
    const b = "BND";
    const head = `From: ${o.from}\r\nTo: ${o.to ?? "me@example.com"}\r\nSubject: ${o.subject}\r\nMessage-ID: <m${uid}@x>\r\nDate: ${(o.date ?? new Date()).toUTCString()}\r\nMIME-Version: 1.0\r\n`;
    const textPart = `Content-Type: text/plain; charset=utf-8\r\n\r\n${o.body}\r\n`;
    const htmlPart = o.html ? `Content-Type: text/html; charset=utf-8\r\n\r\n${o.html}\r\n` : "";
    const att = o.attach ? `Content-Type: text/plain; name="hallo.txt"\r\nContent-Disposition: attachment; filename="hallo.txt"\r\n\r\nINHALT\r\n` : "";
    const parts = [textPart, htmlPart, att].filter(Boolean);
    const raw = parts.length === 1 ? `${head}${textPart}` : `${head}Content-Type: multipart/mixed; boundary=${b}\r\n\r\n${parts.map((p) => `--${b}\r\n${p}`).join("")}--${b}--\r\n`;
    const m = { uid, flags: new Set(o.seen ? ["\\Seen"] : []), raw, from: o.from, to: o.to ?? "me@example.com", subject: o.subject, date: o.date ?? new Date(), size: raw.length };
    this.folders.get(folder)!.msgs.push(m);
    return uid;
  }
}

const addr = (s: string) => { const m = s.match(/^(.*?)\s*<(.+)>$/); return m ? { name: m[1].replace(/"/g, ""), address: m[2] } : { name: "", address: s }; };

export function fakeFactory(box: FakeBox) {
  return () => {
    let cur = "INBOX";
    const msgs = () => box.folders.get(cur)!.msgs;
    const pick = (set: string, uid: boolean) => {
      const all = msgs();
      if (set.includes(":")) { const [a, b] = set.split(":"); return all.filter((_, i) => i + 1 >= Number(a) && i + 1 <= Number(b)); }
      const ids = set.split(",").map(Number);
      return all.filter((m, i) => ids.includes(uid ? m.uid : i + 1));
    };
    const env = (m: FakeMsg) => ({ messageId: `<m${m.uid}@x>`, subject: m.subject, date: m.date, from: [addr(m.from)], to: [addr(m.to)] });
    const c = {
      usable: true,
      on() {}, async connect() {}, async logout() {}, close() {},
      mailbox: { exists: 0 },
      async list() { return [...box.folders].map(([path, f]) => ({ path, name: path, delimiter: "/", specialUse: f.special, flags: new Set<string>() })); },
      async status(p: string) { const f = box.folders.get(p)!; return { messages: f.msgs.length, unseen: f.msgs.filter((m) => !m.flags.has("\\Seen")).length }; },
      async getMailboxLock(p: string) { cur = p; c.mailbox = { exists: msgs().length }; return { release() {} }; },
      async *fetch(set: string | number[], _f: unknown, o?: { uid?: boolean }) {
        const list = Array.isArray(set) ? msgs().filter((m) => set.includes(m.uid)) : pick(set, !!o?.uid);
        for (const m of list) yield { uid: m.uid, flags: m.flags, envelope: env(m), size: m.size, source: Buffer.from(m.raw), bodyStructure: { childNodes: /hallo\.txt/.test(m.raw) ? [{ disposition: "attachment" }] : [] } };
      },
      async fetchOne(set: string) { const m = pick(set, true)[0]; return m ? { source: Buffer.from(m.raw), flags: m.flags } : false; },
      async search(crit: { seen?: boolean; flagged?: boolean; or?: Record<string, string>[] }) {
        return msgs().filter((m) => (crit.seen === false ? !m.flags.has("\\Seen") : true) && (crit.flagged ? m.flags.has("\\Flagged") : true) &&
          (!crit.or || crit.or.some((o) => Object.values(o).some((v) => (m.subject + m.from + m.raw).toLowerCase().includes(v.toLowerCase()))))).map((m) => m.uid);
      },
      async messageFlagsAdd(set: string, fl: string[]) { pick(set, true).forEach((m) => fl.forEach((f) => m.flags.add(f))); return true; },
      async messageFlagsRemove(set: string, fl: string[]) { pick(set, true).forEach((m) => fl.forEach((f) => m.flags.delete(f))); return true; },
      async messageMove(set: string, to: string) { const mv = pick(set, true); box.folders.get(cur)!.msgs = msgs().filter((m) => !mv.includes(m)); box.folders.get(to)!.msgs.push(...mv); return true; },
      async messageDelete(set: string) { const mv = set === "1:*" ? [...msgs()] : pick(set, true); box.folders.get(cur)!.msgs = msgs().filter((m) => !mv.includes(m)); return true; },
      async append(folder: string, raw: Buffer, flags: string[]) { box.appended.push({ folder, raw: raw.toString(), flags }); return { destination: folder }; },
      async mailboxCreate(n: string) { box.folders.set(n, { msgs: [] }); return {}; },
    };
    return c as unknown as ImapFlow;
  };
}
