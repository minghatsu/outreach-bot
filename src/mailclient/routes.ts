/** API des Mailprogramms (public/mail.html, mail-view.html, mail-compose.html). Alles live per IMAP/SMTP vom Postfach. */
import { mailTemplates, saveMailTemplates } from "../library.ts";
import { blockReasonForEmail } from "../blocklist/store.ts";
import express from "express";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { loadAccounts } from "../email/accounts.ts";
import { safeFilename, hasRemoteContent, wrapMailHtml, textToSafeHtml, prefixSubject, quoteBlock, fmtAddr } from "./folders.ts";
import * as im from "./imap.ts";
import { syncReadState, readStateFresh } from "../inbox/email-sync.ts";
import { unreadCount } from "../inbox/store.ts";
import * as outbox from "./outbox.ts";
import { mailEvents } from "./watch.ts";
import { getSetting, setSetting } from "../db.ts";
import { klartext } from "../texte.ts";

export const mailRouter = express.Router();

const wrap =
  (fn: (req: express.Request) => unknown) =>
  async (req: express.Request, res: express.Response) => {
    try {
      res.json((await fn(req)) ?? { ok: true });
    } catch (e) {
      res.status(400).json({ error: friendly(e) });
    }
  };

function friendly(e: unknown): string {
  const err = e as { message?: string; responseText?: string; authenticationFailed?: boolean; code?: string };
  if (err.authenticationFailed || /AUTHENTICATIONFAILED|Invalid credentials|LOGIN failed/i.test(err.responseText ?? err.message ?? "")) return "Die Anmeldung am Postfach hat nicht geklappt. Bitte prüfe Adresse und Passwort unter Einstellungen → E-Mail-Postfächer.";
  if (["ENOTFOUND", "ETIMEDOUT", "ECONNREFUSED", "ECONNRESET", "EAI_AGAIN"].includes(err.code ?? "")) return "Der Postfach-Server ist gerade nicht erreichbar. Bitte prüfe das Internet und versuche es gleich noch einmal.";
  return klartext(e);
}

// Links aus Mails im Standard-Browser öffnen. Nur für das Programmfenster am eigenen Rechner
// (nicht über den Handy-Zugang); dort würde ein Link sonst in einem zweiten Programmfenster landen.
mailRouter.post("/open-link", (req, res) => {
  let url: URL;
  try { url = new URL(String(req.body?.url ?? "")); } catch { return res.status(400).json({ error: "Dieser Link lässt sich nicht öffnen. Bitte kopiere ihn und öffne ihn selbst im Browser." }); }
  if (res.locals.remote || !["http:", "https:"].includes(url.protocol)) return res.status(404).json({ error: "Das gibt es nicht mehr. Bitte lade die Seite neu." });
  const cmd = process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url.href]] as const
    : process.platform === "darwin" ? ["open", [url.href]] as const : ["xdg-open", [url.href]] as const;
  try {
    const c = spawn(cmd[0], [...cmd[1]], { detached: true, stdio: "ignore" });
    c.on("error", () => {});
    c.unref();
    res.json({ ok: true });
  } catch { res.status(500).json({ error: "Der Browser ließ sich nicht öffnen. Bitte kopiere den Link und öffne ihn selbst." }); }
});

const acc = (req: express.Request) => im.accountByUser(String(req.query.account ?? req.body?.account ?? ""));
const uidOf = (v: unknown) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new Error("Diese Mail gibt es nicht mehr. Bitte lade das Postfach neu.");
  return n;
};
const folderOf = (v: unknown) => {
  const s = String(v ?? "");
  if (!s || s.length > 200 || /[\u0000-\u001f]/.test(s)) throw new Error("Diesen Ordner gibt es nicht. Bitte wähle einen Ordner aus der Liste.");
  return s;
};

mailRouter.get("/api/mail/accounts", wrap(() => ({ accounts: loadAccounts().map((a) => ({ user: a.user, fromName: a.fromName })) })));

// Posteingang-Zahl = Zahl am Reiter, in der Seitenleiste, am Programmsymbol und auf dem Handy:
// erst den Abgleich mit dem Postfach abwarten, dann dieselbe Zahl nehmen (alle ungelesenen Mails, auch Newsletter).
mailRouter.get("/api/mail/folders", wrap(async (req) => {
  const a = acc(req);
  const [folders] = await Promise.all([im.listFolders(a), Promise.race([readStateFresh(a), new Promise((r) => setTimeout(r, 6000).unref())])]);
  const n = unreadCount("email", a.user);
  return { folders: folders.map((f) => (f.role === "inbox" ? { ...f, unseen: n } : f)) };
}));

mailRouter.get("/api/mail/messages", wrap((req) =>
  im.listMessages(acc(req), {
    folder: folderOf(req.query.folder), q: String(req.query.q ?? "").slice(0, 200),
    unread: req.query.unread === "1", flagged: req.query.flagged === "1", page: Number(req.query.page ?? 0) || 0, pageSize: Number(req.query.pageSize ?? 0) || undefined,
  })));

mailRouter.get("/api/mail/message", wrap(async (req) => {
  const m = await im.getMessage(acc(req), folderOf(req.query.folder), uidOf(req.query.uid));
  void syncReadState(acc(req)); // im Hintergrund, damit die Mail nicht langsamer aufgeht
  const remote = req.query.images === "1";
  const body = m.html ? m.html : `<div style="white-space:normal">${textToSafeHtml(m.text)}</div>`;
  const { html, text, ...rest } = m;
  return { ...rest, text, hasHtml: !!html, hasRemote: !!html && hasRemoteContent(html), srcdoc: wrapMailHtml(body, remote) };
}));

mailRouter.get("/api/mail/attachment", async (req, res) => {
  try {
    const at = await im.getAttachment(acc(req), folderOf(req.query.folder), uidOf(req.query.uid), Number(req.query.idx));
    // Bekannte, ungefährliche Typen mit echtem Typ ausliefern, damit das Handy eine passende App zum Öffnen findet
    const viewable = /^(application\/pdf|image\/(png|jpe?g|gif|webp)|text\/plain|audio\/[\w.+-]+|video\/[\w.+-]+|application\/vnd\.openxmlformats-officedocument\.[\w.+-]+|application\/(msword|vnd\.ms-(excel|powerpoint)))$/i;
    res.setHeader("Content-Type", viewable.test(at.contentType ?? "") ? at.contentType : "application/octet-stream");
    res.setHeader("Content-Disposition", `attachment; filename="${safeFilename(at.filename).replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(at.filename)}`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(at.content);
  } catch (e) {
    res.status(400).json({ error: friendly(e) });
  }
});

const uidList = (v: unknown) => {
  const l = (Array.isArray(v) ? v : []).map(uidOf);
  if (!l.length || l.length > 500) throw new Error("Es ist keine Mail ausgewählt. Bitte hake zuerst eine oder mehrere Mails an.");
  return l;
};

mailRouter.post("/api/mail/flags", wrap(async (req) => {
  await im.setFlags(acc(req), folderOf(req.body?.folder), uidList(req.body?.uids), (req.body?.add ?? []).map(String), (req.body?.remove ?? []).map(String));
  void syncReadState(acc(req), (req.body?.remove ?? []).map(String).includes("\\Seen")); // Zahl am Reiter im Hintergrund nachführen
}));

mailRouter.post("/api/mail/move", wrap(async (req) => {
  const result = await im.moveMessages(acc(req), folderOf(req.body?.folder), uidList(req.body?.uids), String(req.body?.to ?? ""));
  void syncReadState(acc(req)); // Löschen/Verschieben senkt die Ungelesen-Zahl sofort
  return { result };
}));

mailRouter.post("/api/mail/empty", wrap((req) => im.emptyFolder(acc(req), folderOf(req.body?.folder))));
mailRouter.post("/api/mail/folder", wrap((req) => im.createFolder(acc(req), String(req.body?.name ?? ""))));

// ---- Anhänge hochladen (roh, bis 20 MB) und kurz im Speicher halten ----
const uploads = new Map<string, { name: string; content: Buffer; type: string; at: number }>();
mailRouter.post("/api/mail/upload", express.raw({ type: "application/octet-stream", limit: "20mb" }), wrap((req) => {
  const body = req.body as Buffer;
  if (!Buffer.isBuffer(body) || !body.length) throw new Error("Die Datei ist leer. Bitte wähle eine andere Datei.");
  const now = Date.now();
  for (const [k, v] of uploads) if (now - v.at > 30 * 60_000) uploads.delete(k);
  if (uploads.size >= 40 || [...uploads.values()].reduce((n, u) => n + u.content.length, 0) + body.length > 150 * 1048576) throw new Error("Das sind zu viele Anhänge auf einmal. Bitte sende die Mail zuerst ab und hänge den Rest an eine neue Mail.");
  const id = randomBytes(12).toString("hex");
  const name = safeFilename(decodeURIComponent(String(req.query.name ?? "anhang")));
  uploads.set(id, { name, content: body, type: String(req.query.type ?? "application/octet-stream").slice(0, 100), at: now });
  return { id, name, size: body.length };
}));

/** Baut die Mail aus der Anfrage (Entwurf oder Senden). */
async function outMail(req: express.Request): Promise<{ a: ReturnType<typeof acc>; m: im.OutMail }> {
  const a = acc(req);
  const b = req.body ?? {};
  const attachments: NonNullable<im.OutMail["attachments"]> = [];
  for (const id of Array.isArray(b.uploads) ? b.uploads.map(String) : []) {
    const u = uploads.get(id);
    if (u) attachments.push({ filename: u.name, content: u.content, contentType: u.type });
  }
  if (b.forwardOf) {
    const f = b.forwardOf as { folder?: unknown; uid?: unknown };
    const full = await im.getMessage(a, folderOf(f.folder), uidOf(f.uid));
    for (const at of full.attachments.filter((x) => !x.inline)) {
      const c = await im.getAttachment(a, folderOf(f.folder), uidOf(f.uid), at.idx);
      attachments.push({ filename: c.filename, content: c.content, contentType: c.contentType });
    }
  }
  const m: im.OutMail = {
    to: im.parseRecipients(b.to), cc: im.parseRecipients(b.cc), bcc: im.parseRecipients(b.bcc),
    subject: String(b.subject ?? "").replace(/[\r\n]+/g, " ").slice(0, 300),
    text: String(b.text ?? ""),
    inReplyTo: b.inReplyTo ? String(b.inReplyTo).slice(0, 500) : undefined,
    references: Array.isArray(b.references) ? b.references.map(String).slice(-30) : undefined,
    attachments,
    receipt: b.receipt === true,
  };
  return { a, m };
}

/** Zeitpunkt aus der Anfrage: geplant (ISO) oder nach der Rückgängig-Frist (Standard 10 s). */
function whenOf(b: Record<string, unknown>): number {
  if (b.sendAt) {
    const t = Date.parse(String(b.sendAt));
    if (!Number.isFinite(t)) throw new Error("Die Uhrzeit zum Senden ist nicht gültig. Bitte wähle sie noch einmal.");
    if (t > Date.now() + 366 * 86400_000) throw new Error("Die Uhrzeit liegt zu weit in der Zukunft. Bitte wähle einen Termin im nächsten Jahr oder früher.");
    return Math.max(t, Date.now() + 2000);
  }
  const d = Number(b.delaySec ?? 10);
  return Date.now() + 1000 * (Number.isFinite(d) ? Math.min(Math.max(d, 0), 120) : 10);
}

mailRouter.post("/api/mail/send", wrap(async (req) => {
  const { a, m } = await outMail(req);
  const at = whenOf(req.body ?? {});
  for (const addr of im.envelopeOf(m)) {
    const why = blockReasonForEmail(addr);
    if (why) throw new Error(`Nicht gesendet: ${addr} steht auf der Sperrliste (${why}). Bitte nimm die Adresse unter Sperrlisten heraus, wenn das nicht stimmt.`);
  }
  const rep = req.body?.replyTo as { folder?: unknown; uid?: unknown } | undefined;
  const id = outbox.enqueue(a.user, m, await im.buildRaw(a, m), at, null, rep?.uid ? { folder: folderOf(rep.folder), uid: uidOf(rep.uid) } : null);
  return { ok: true, id, sendAt: at };
}));

/** Serienmail: jede Person bekommt ihre eigene Mail, mit Abstand in Sekunden, Platzhalter {{Vorname}} usw. */
mailRouter.post("/api/mail/bulk", wrap(async (req) => {
  const { a, m } = await outMail({ ...req, body: { ...req.body, to: "x@x.xx" } } as express.Request);
  const list = outbox.parseRecipientLines(String(req.body?.recipients ?? ""));
  if (!list.length) throw new Error("Bitte trage Empfänger ein, eine Adresse pro Zeile.");
  const r = await outbox.enqueueBulk(a, { ...m, to: [], cc: [], bcc: [] }, list, whenOf(req.body ?? {}), Number(req.body?.intervalSec ?? 5) || 5);
  return { ok: true, ...r };
}));

mailRouter.get("/api/mail/outbox", wrap(() => ({ items: outbox.list() })));
mailRouter.post("/api/mail/outbox/:id/cancel", wrap((req) => ({ canceled: outbox.cancel(Number(req.params.id), req.body?.batch === true) })));
mailRouter.post("/api/mail/outbox/:id/reschedule", wrap((req) => {
  const ok = outbox.reschedule(Number(req.params.id), Date.parse(String(req.body?.sendAt)));
  if (!ok) throw new Error("Diese Mail ist schon unterwegs oder wurde abgebrochen. Du kannst sie nicht mehr ändern.");
  return { ok };
}));
mailRouter.post("/api/mail/outbox/:id/now", wrap((req) => ({ ok: outbox.sendNow(Number(req.params.id)) })));

// ---- Signaturen und Vorlagen (lokal gespeichert) ----
mailRouter.get("/api/mail/prefs", wrap(() => ({
  signatures: getSetting<Record<string, string>>("mailSignatures", {}),
  templates: mailTemplates(),
})));
mailRouter.post("/api/mail/prefs", wrap((req) => {
  const sig = req.body?.signatures;
  if (sig && typeof sig === "object") {
    setSetting("mailSignatures", Object.fromEntries(Object.entries(sig).slice(0, 30).map(([k, v]) => [k, String(v).slice(0, 4000)])));
  }
  const t = req.body?.templates;
  if (Array.isArray(t)) {
    saveMailTemplates(t); // gemeinsame Bibliothek (src/library.ts), je LinkedIn-Konto
  }
}));

mailRouter.post("/api/mail/draft", wrap(async (req) => {
  const { a, m } = await outMail(req);
  return { ok: true, saved: await im.saveDraft(a, m) };
}));

/** Vorlage für Antworten und Weiterleiten: Empfänger, Betreff, Zitat. */
mailRouter.get("/api/mail/compose-init", wrap(async (req) => {
  const a = acc(req);
  const mode = String(req.query.mode ?? "new");
  if (mode === "new") return { account: a.user, to: String(req.query.to ?? ""), cc: String(req.query.cc ?? ""), subject: String(req.query.subject ?? "").slice(0, 300), text: String(req.query.body ?? "").slice(0, 20000), references: [], inReplyTo: "" };
  const m = await im.getMessage(a, folderOf(req.query.folder), uidOf(req.query.uid));
  const own = new Set(loadAccounts().map((x) => x.user));
  const from = fmtAddr(m.from);
  const when = m.date ? new Date(m.date) : null;
  const body = m.text || "";
  if (mode === "forward") {
    return {
      account: a.user, to: "", cc: "", subject: prefixSubject(m.subject, "forward"),
      text: quoteBlock(from, when, body, "forward"), references: m.references, inReplyTo: "",
      forwardOf: { folder: String(req.query.folder), uid: m.uid }, attachments: m.attachments.filter((x) => !x.inline),
    };
  }
  const replyTo = m.replyTo[0] ?? m.from;
  const to = [fmtAddr(replyTo)];
  let cc: string[] = [];
  if (mode === "replyall") {
    const seen = new Set([replyTo.address.toLowerCase()]);
    cc = [...m.to, ...m.cc].filter((x) => !own.has(x.address.toLowerCase()) && !seen.has(x.address.toLowerCase()) && seen.add(x.address.toLowerCase())).map(fmtAddr);
  }
  return {
    account: a.user, to: to.join(", "), cc: cc.join(", "), subject: prefixSubject(m.subject, "reply"),
    text: quoteBlock(from, when, body, "reply"),
    inReplyTo: m.messageId, references: [...m.references, ...(m.messageId ? [m.messageId] : [])],
    replyTo: { folder: String(req.query.folder), uid: m.uid },
  };
}));

/** Live-Meldungen für die offene Mail-Seite (neue Mail eingetroffen). */
mailRouter.get("/api/mail/events", (req, res) => {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  res.write("retry: 5000\n\n");
  const on = (e: unknown) => res.write(`data: ${JSON.stringify(e)}\n\n`);
  mailEvents.on("mail", on);
  const ka = setInterval(() => res.write(": ok\n\n"), 25_000);
  req.on("close", () => { clearInterval(ka); mailEvents.off("mail", on); });
});
