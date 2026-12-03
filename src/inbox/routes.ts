import express from "express";
import { db, setSetting, getSetting, logAction } from "../db.ts";
import { recordActionFailure } from "../problems.ts";
import { MAIN_ACCOUNT, currentAccountId } from "../scope.ts";
import { canDo } from "../limits.ts";
import { isPaused, pause } from "../engine.ts";
import * as li from "../linkedin.ts";
import { blockReason } from "../watchdog.ts";
import * as store from "./store.ts";
import { sendReply } from "./send.ts";
import * as sched from "./scheduled.ts";
import { getTemplate, renderTemplate } from "../library.ts";
import { generateReply, isConfigured } from "../ai/claude.ts";
import { getProfile } from "../ai/store.ts";
import { blockReasonForConversation } from "../blocklist/store.ts";
import { trashEmailConversation } from "./email-sync.ts";
import { loadAccounts } from "../email/accounts.ts";
import { PROVIDERS } from "../email/providers.ts";
import { inboxUnseen } from "../mailclient/imap.ts";
import { MANUAL_PAUSE, inboxSettings, linkedInBlocker, runEmailSync, runLinkedInSync, saveInboxSettings, type InboxSettings } from "./sync.ts";
import { klartext } from "../texte.ts";

/** Gemeinsame Inbox: /api/inbox/… (Schutz über die localOnly-Middleware in server.ts). */
export const inboxRouter = express.Router();

const wrap =
  (fn: (req: express.Request) => unknown) =>
  async (req: express.Request, res: express.Response) => {
    try {
      res.json((await fn(req)) ?? { ok: true });
    } catch (e) {
      res.status(400).json({ error: klartext(e) });
    }
  };

const idOf = (req: express.Request) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new Error("Diese Unterhaltung gibt es nicht. Bitte lade die Seite neu.");
  // nur Unterhaltungen des gewählten Kontos: fremde Nummern sind „nicht gefunden“
  const conv = store.getConversationInScope(id);
  if (!conv) throw new Error("Diese Unterhaltung gibt es nicht mehr. Bitte lade die Seite neu.");
  return conv;
};

inboxRouter.get("/status", wrap(async () => ({
  sync: store.syncStatus(),
  settings: inboxSettings(),
  unread: await totalUnread(),
  unreadLinkedin: store.unreadCount("linkedin"),
  linkedinBlocked: linkedInBlocker(),
  emailAccounts: loadAccounts().length,
  // Kurzname je Postfach für die Reiter der Handy-Inbox (IONOS, GMX, Gmail …)
  mailboxes: loadAccounts().map((a) => ({
    user: a.user,
    label: (PROVIDERS.find((p) => p.imapHost && p.imapHost === a.imapHost)?.label ?? a.user).split(/[ /]/)[0],
  })),
})));

inboxRouter.post("/settings", wrap((req) => {
  const cur = inboxSettings();
  const next: InboxSettings = {
    email: typeof req.body?.email === "boolean" ? req.body.email : cur.email,
    linkedin: typeof req.body?.linkedin === "boolean" ? req.body.linkedin : cur.linkedin,
  };
  saveInboxSettings(next);
  return next;
}));

inboxRouter.get("/conversations", wrap((req) => {
  const q = req.query;
  const channel = q.channel === "email" || q.channel === "linkedin" ? q.channel : undefined;
  return store.listConversations({
    channel,
    unread: q.unread === "1",
    replied: q.replied === "none" || q.replied === "yes" ? q.replied : undefined,
    bulk: q.bulk === "1",
    q: typeof q.q === "string" ? q.q.slice(0, 100) : undefined,
    planned: q.planned === "1",
    reminder: q.reminder === "1",
    archived: q.archived === "1",
    last: q.last === "in" || q.last === "out" ? q.last : undefined,
    from: typeof q.from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(q.from) ? q.from : undefined,
    to: typeof q.to === "string" && /^\d{4}-\d{2}-\d{2}$/.test(q.to) ? q.to : undefined,
    tagsIn: typeof q.tagsIn === "string" ? q.tagsIn.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 20) : undefined,
    tagsOut: typeof q.tagsOut === "string" ? q.tagsOut.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 20) : undefined,
    contactId: q.contact ? Number(q.contact) || undefined : undefined,
    before: typeof q.before === "string" ? q.before.slice(0, 19) : undefined,
    limit: Number(q.limit) || 50,
  });
}));

inboxRouter.get("/conversations/:id", wrap((req) => {
  const conv = idOf(req);
  if (req.query.keepUnread !== "1") store.markRead(conv.id, true);
  return { conversation: { ...conv, unread: req.query.keepUnread === "1" ? conv.unread : 0 }, messages: store.messagesWithReactions(conv.id), contact: store.contactDetail(conv.contact_id) };
}));

/** Reiter der Inbox: LinkedIn und jedes Postfach, mit Zahl der Ungelesenen, in der gespeicherten Reihenfolge. */
const unseenCache = new Map<string, { at: number; n: number | null }>();
async function mailUnseen(a: ReturnType<typeof loadAccounts>[number]): Promise<number | null> {
  const c = unseenCache.get(a.user);
  if (c && Date.now() - c.at < 10_000) return c.n;
  let n: number | null = c?.n ?? null; // bei einem Fehler bleibt die letzte bekannte Zahl
  try { n = await Promise.race([inboxUnseen(a), new Promise<never>((_, rej) => setTimeout(() => rej(new Error("Das hat zu lange gedauert. Bitte versuche es noch einmal.")), 8000).unref())]); } catch { /* Postfach gerade nicht erreichbar */ }
  unseenCache.set(a.user, { at: Date.now(), n });
  return n;
}
/** Für Gesamtzahl (Taskleiste, Status): nie länger als 1,5 s auf ein Postfach warten, sonst die letzte bekannte Zahl. */
function mailUnseenFast(a: ReturnType<typeof loadAccounts>[number]): Promise<number | null> {
  const last = unseenCache.get(a.user)?.n ?? null;
  return Promise.race([mailUnseen(a), new Promise<number | null>((r) => setTimeout(() => r(last), 1500).unref())]);
}
/** Die Reiter samt Zahlen (Grundlage für die Ansicht und für die Gesamtzahl). */
async function buildTabs(fast = false) {
  const tabs: { id: string; kind: "linkedin" | "mail"; label: string; sub?: string; unread: number | null }[] = [
    { id: "linkedin", kind: "linkedin", label: "LinkedIn", unread: store.unreadCount("linkedin") },
  ];
  const accounts = loadAccounts();
  // Mehrere Konten: jedes sieht nur die Mails, die zu seinen Kontakten passen.
  // (Gibt es mehrere Konten, gilt für alle der Stand der eigenen Unterhaltungen; sonst der Stand direkt im Postfach.)
  const own = currentAccountId() !== MAIN_ACCOUNT || (db.prepare("SELECT COUNT(*) AS n FROM accounts WHERE active = 1").get() as { n: number }).n > 1;
  const counts = own
    ? accounts.map((a) => store.unreadCount("email", a.user))
    : await Promise.all(accounts.map((a) => (fast ? mailUnseenFast(a) : mailUnseen(a))));
  accounts.forEach((a, i) => {
    const prov = PROVIDERS.find((p) => p.imapHost === a.imapHost) ?? PROVIDERS.find((p) => p.domains.includes(a.user.split("@")[1] ?? ""));
    tabs.push({ id: `mail:${a.user}`, kind: "mail", label: prov?.label.split(" ")[0] ?? "E-Mail", sub: a.user, unread: counts[i] });
  });
  const order = getSetting<string[]>("inboxTabOrder", []);
  const rank = (id: string) => { const i = order.indexOf(id); return i < 0 ? 1e6 : i; };
  return tabs.map((t, i) => ({ t, i })).sort((x, y) => rank(x.t.id) - rank(y.t.id) || x.i - y.i).map((x) => x.t);
}
inboxRouter.get("/tabs", wrap(() => buildTabs()));

/** Gesamtzahl der Ungelesenen = Summe der Zahlen an den Reitern (Seitenleiste, Taskleiste, App-Symbol). */
export async function totalUnread(): Promise<number> {
  return (await buildTabs(true)).reduce((n, t) => n + (t.unread ?? 0), 0);
}

inboxRouter.post("/tabs/order", wrap((req) => {
  const o = req.body?.order;
  if (!Array.isArray(o) || o.length > 20 || o.some((x) => typeof x !== "string" || x.length > 200)) throw new Error("Die Reihenfolge passt nicht. Bitte ziehe die Reiter noch einmal.");
  setSetting("inboxTabOrder", o);
}));

inboxRouter.get("/tags", wrap(() => store.allTags()));

/** E-Mail endgültig löschen (Papierkorb des Postfachs). LinkedIn kennt nur Archivieren. */
inboxRouter.post("/conversations/:id/trash", wrap(async (req) => {
  const conv = idOf(req);
  if (conv.channel !== "email") throw new Error("LinkedIn-Gespräche lassen sich nur ablegen, nicht löschen. Bitte wähle „Ablegen“.");
  return { ok: true, ...(await trashEmailConversation(conv)) };
}));

inboxRouter.post("/conversations/:id/archive", wrap((req) => {
  store.setArchived(idOf(req).id, req.body?.archived !== false);
}));

inboxRouter.post("/conversations/:id/reminder", wrap((req) => {
  const d = req.body?.days;
  if (d !== null && !(Number.isInteger(d) && d >= 1 && d <= 365)) throw new Error("Bitte wähle eine Erinnerung zwischen 1 und 365 Tagen.");
  store.setReminder(idOf(req).id, d);
}));

inboxRouter.post("/conversations/:id/read", wrap((req) => {
  const conv = idOf(req);
  store.markRead(conv.id, req.body?.read !== false);
}));

inboxRouter.post("/conversations/:id/ai-reply", wrap(async (req) => {
  const conv = idOf(req);
  if (!isConfigured()) throw new Error("Für die KI-Antwort fehlt der Schlüssel. Bitte trage ihn unter Einstellungen → Zugänge ein.");
  const history = store.messagesOf(conv.id).map((m) => ({ who: m.direction === "out" ? "me" as const : "them" as const, text: m.body }));
  if (!history.length) throw new Error("In dieser Unterhaltung gibt es noch keine Nachrichten. Bitte schreibe zuerst selbst eine.");
  const text = await generateReply(store.cleanName(conv.counterpart_name ?? ""), history, getProfile());
  return { text };
}));

/** Vorlage aus der Bibliothek für diese Unterhaltung: Platzhalter mit den Angaben der Person gefüllt. */
inboxRouter.post("/conversations/:id/template", wrap((req) => {
  const conv = idOf(req);
  const t = getTemplate(Number(req.body?.templateId));
  if (!t) throw new Error("Diese Vorlage gibt es nicht mehr. Bitte lade die Seite neu.");
  const k = store.contactDetail(conv.contact_id) as { first_name?: string; last_name?: string; company?: string; position?: string } | null;
  return renderTemplate(t, { ...(k ?? {}), fullName: store.cleanName(conv.counterpart_name ?? "") });
}));

inboxRouter.post("/conversations/:id/reply", wrap(async (req) => {
  const conv = idOf(req);
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text) throw new Error("Bitte schreibe zuerst einen Text.");
  if (text.length > 8000) throw new Error("Der Text ist zu lang. Bitte kürze ihn auf höchstens 8000 Zeichen.");
  if (conv.channel !== "email") {
    const why = blockReasonForConversation(conv.contact_id, conv.counterpart_name);
    if (why) throw new Error(`Nicht gesendet: Die Person steht auf der Sperrliste (${why}). Bitte nimm sie unter Sperrlisten heraus, wenn das nicht stimmt.`);
  }
  await sendReply(conv, text);
  return { ok: true, messages: store.messagesWithReactions(conv.id) };
}));

/** Zeitversetzt senden: planen, ansehen, ändern, abbrechen. Gesendet wird von sched.startScheduled(). */
inboxRouter.post("/conversations/:id/schedule", wrap((req) => ({ ok: true, scheduled: sched.schedule(idOf(req), req.body?.text, req.body?.at) })));
inboxRouter.get("/scheduled", wrap((req) => {
  const c = req.query.conversation ? Number(req.query.conversation) : undefined;
  if (c !== undefined && (!Number.isInteger(c) || c <= 0)) throw new Error("Diese Unterhaltung gibt es nicht. Bitte lade die Seite neu.");
  return sched.list(c);
}));
const schedId = (req: express.Request) => { const n = Number(req.params.sid); if (!Number.isInteger(n) || n <= 0) throw new Error("Diese Unterhaltung gibt es nicht. Bitte lade die Seite neu."); return n; };
inboxRouter.post("/scheduled/:sid", wrap((req) => ({ ok: true, scheduled: sched.update(schedId(req), { text: req.body?.text, at: req.body?.at }) })));
inboxRouter.post("/scheduled/:sid/cancel", wrap((req) => { sched.cancel(schedId(req)); }));

/**
 * Emoji-Reaktion auf eine einzelne LinkedIn-Nachricht setzen (on: true) oder zurücknehmen (on: false).
 * Wird wirklich bei LinkedIn gesetzt; zählt gegen das Tageslimit für Reaktionen, mit zufälliger Pause davor.
 */
inboxRouter.post("/conversations/:id/messages/:mid/react", wrap(async (req) => {
  const conv = idOf(req);
  if (conv.channel !== "linkedin") throw new Error("Reaktionen gibt es nur bei LinkedIn-Nachrichten.");
  const mid = Number(req.params.mid);
  const msg = Number.isInteger(mid) && mid > 0 ? store.messageInConversation(conv.id, mid) : undefined;
  if (!msg) throw new Error("Diese Nachricht gibt es nicht mehr. Bitte lade die Unterhaltung neu.");
  const emoji = req.body?.emoji;
  if (!(store.REACTION_EMOJIS as readonly string[]).includes(emoji)) throw new Error("Dieses Emoji bietet LinkedIn nicht an. Bitte wähle ein anderes.");
  const on = req.body?.on !== false;
  if (!conv.thread_url) throw new Error("Diese Unterhaltung ist noch nicht geladen. Bitte rufe zuerst die Nachrichten ab (Inbox → Abrufen).");
  const p = isPaused();
  if (p.paused && p.reason !== MANUAL_PAUSE) throw new Error(`Der Planer ist angehalten${p.reason ? ` (${p.reason})` : ""}. Zum Schutz deines Kontos reagiere bitte direkt in LinkedIn.`);
  // Zurücknehmen zählt nicht mit; Setzen braucht ein freies Tageslimit
  // Zurücknehmen bleibt immer möglich
  const wdReact = on ? blockReason("react") : null;
  if (wdReact) throw new Error(wdReact);
  if (on && !canDo("react")) throw new Error("Für heute sind keine Reaktionen mehr möglich. Bitte versuche es morgen noch einmal.");
  const r = await li.reactToMessage(conv.thread_url, { text: msg.body, fromEnd: store.laterSameText(msg) }, emoji, on);
  if (on || r.kind !== "done") logAction("react", r.kind === "done", r.kind === "done" ? `Reaktion ${emoji}` : (r as { detail?: string }).detail ?? null, conv.contact_id ?? undefined);
  if (r.kind === "fail") recordActionFailure("react", r.detail);
  if (r.kind === "pause") pause(r.detail);
  if (r.kind !== "done") throw new Error((r as { detail?: string }).detail ?? "Die Reaktion hat nicht geklappt. Bitte reagiere direkt in LinkedIn.");
  store.setReaction(msg.id, "me", emoji, on);
  return { ok: true, messages: store.messagesWithReactions(conv.id) };
}));

inboxRouter.post("/sync", wrap(async (req) => {
  const channel = req.body?.channel;
  if (channel === "linkedin") return { linkedin: await runLinkedInSync({ manual: true }) };
  if (channel === "email") return { email: await runEmailSync() };
  throw new Error("Bitte wähle, ob es um E-Mail oder LinkedIn geht.");
}));
