/**
 * LinkedIn-Nachrichten in die Inbox holen. Bewusst vorsichtig:
 * - nur alle 90–150 Minuten (unabhängig von den Arbeitszeiten), nicht nach einer Warnung von LinkedIn
 * - pro Lauf höchstens 10 Unterhaltungen öffnen (beim allerersten Lauf 15), und nur solche, deren Vorschau sich geändert hat
 * - höchstens 60 geöffnete Unterhaltungen pro Tag
 */
import { db, getAccountSetting, logAction } from "../db.ts";
import { getLimits, limitDayKey } from "../limits.ts";
import { currentAccountId } from "../scope.ts";
import { normalizeLinkedInUrl } from "../csv.ts";
import * as li from "../linkedin.ts";
import * as store from "./store.ts";
import { sleep } from "../util.ts";

const LI_MAX_OPENS_PER_RUN = 60;
/** Unterhaltungen, die noch nie abgerufen wurden (Erstimport des ganzen Postfachs) */
const LI_MAX_NEW_PER_RUN = 100;
const LI_MAX_OPENS_PER_DAY = 500;

const MONTHS: Record<string, number> = {
  jan: 0, januar: 0, january: 0, feb: 1, februar: 1, february: 1, mär: 2, märz: 2, mar: 2, march: 2, maerz: 2,
  apr: 3, april: 3, mai: 4, may: 4, jun: 5, juni: 5, june: 5, jul: 6, juli: 6, july: 6, aug: 7, august: 7,
  sep: 8, sept: 8, september: 8, okt: 9, oktober: 9, oct: 9, october: 9, nov: 10, november: 10,
  dez: 11, dezember: 11, dec: 11, december: 11,
};
const WEEKDAYS: Record<string, number> = {
  sonntag: 0, sunday: 0, montag: 1, monday: 1, dienstag: 2, tuesday: 2, mittwoch: 3, wednesday: 3,
  donnerstag: 4, thursday: 4, freitag: 5, friday: 5, samstag: 6, saturday: 6,
};

/** Wandelt LinkedIns Zeitangaben ("Heute", "Montag", "12. Nov.", "10:32") in ein Datum um. */
export function parseLiTime(dayLabel: string, timeLabel: string, now = new Date()): Date {
  const d = new Date(now);
  const day = dayLabel.trim().toLowerCase().replace(/\.$/, "");
  if (/^(heute|today)$/.test(day) || !day) {
    // nichts zu tun
  } else if (/^(gestern|yesterday)$/.test(day)) {
    d.setDate(d.getDate() - 1);
  } else if (day in WEEKDAYS) {
    const diff = (d.getDay() - WEEKDAYS[day] + 7) % 7 || 7;
    d.setDate(d.getDate() - diff);
  } else {
    let m: RegExpMatchArray | null;
    let dd: number | null = null, mm: number | null = null, yy: number | null = null;
    if ((m = day.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/))) {
      dd = +m[1]; mm = +m[2] - 1; yy = +m[3] < 100 ? 2000 + +m[3] : +m[3];
    } else if ((m = day.match(/^(\d{1,2})\.?\s*([a-zäöü]+)\.?\s*(\d{4})?$/))) {
      dd = +m[1]; mm = MONTHS[m[2]] ?? null; yy = m[3] ? +m[3] : null;
    } else if ((m = day.match(/^([a-z]+)\.?\s*(\d{1,2}),?\s*(\d{4})?$/))) {
      mm = MONTHS[m[1]] ?? null; dd = +m[2]; yy = m[3] ? +m[3] : null;
    }
    if (dd !== null && mm !== null) {
      d.setFullYear(yy ?? d.getFullYear(), mm, dd);
      if (yy === null && d.getTime() > now.getTime() + 86400_000) d.setFullYear(d.getFullYear() - 1);
    }
  }
  const t = timeLabel.trim().match(/(\d{1,2}):(\d{2})\s*(am|pm)?/i);
  if (t) {
    let h = +t[1];
    if (t[3]) h = (h % 12) + (/pm/i.test(t[3]) ? 12 : 0);
    d.setHours(h, +t[2], 0, 0);
  } else if (!day || /^(heute|today)$/.test(day)) {
    // keine Uhrzeit: jetzt
  } else {
    d.setHours(12, 0, 0, 0);
  }
  return d;
}

/**
 * Stoppt die laufenden Sequenzen eines Kontakts, weil er geantwortet hat. Mit `replyAt` nur Sequenzen,
 * die vor der Antwort schon etwas an ihn geschickt haben (alte Unterhaltungen stoppen nichts).
 */
function stopSequencesForReply(contactId: number, detail: string, replyAt?: Date): number {
  const rows = (
    db
      .prepare(
        `SELECT e.id, e.campaign_id,
           (SELECT min(a.at) FROM actions a WHERE a.contact_id = e.contact_id AND a.campaign_id = e.campaign_id AND a.ok = 1
              AND a.type NOT IN ('reply_detected')) AS first_at
         FROM enrollments e WHERE e.contact_id = ? AND e.state = 'active'`,
      )
      .all(contactId) as { id: number; campaign_id: number; first_at: string | null }[]
  ).filter((r) => !replyAt || (r.first_at !== null && store.sqlTime(replyAt) > r.first_at));
  for (const r of rows) {
    db.prepare("UPDATE enrollments SET state = 'replied', last_error = ? WHERE id = ?").run(detail, r.id);
    logAction("reply_detected", true, detail, contactId, r.campaign_id);
  }
  return rows.length;
}

/** Legt eine gelesene Unterhaltung in der Inbox ab. Gibt die Zahl neuer eingehender Nachrichten zurück. */
export function importThread(
  summary: Pick<li.LiThreadSummary, "threadId" | "url" | "name" | "preview" | "timeLabel"> & { avatarUrl?: string },
  thread: li.LiThread,
  myName: string,
  now = new Date(),
  historic = false,
): number {
  const name = store.cleanName(thread.name || summary.name);
  const profileUrl = thread.profileUrl ? normalizeLinkedInUrl(thread.profileUrl) || null : null;
  const contactId = store.contactByLinkedIn(profileUrl, name) ?? store.ensureContact(profileUrl, name);
  const key = store.liThreadKey(summary.threadId);
  let conv = store.conversationByKey(key);
  if (!conv && contactId) {
    // vom Planer angelegte Unterhaltung (vor dem ersten Abruf) übernehmen
    const pending = store.conversationByKey(`li:contact:${contactId}`);
    if (pending) {
      store.updateConversation(pending.id, { thread_key: key, thread_url: summary.url });
      conv = store.getConversation(pending.id);
    }
  }
  // Unterhaltung zum ersten Mal abgerufen: ältere Nachrichten darin sind Verlauf, nicht ungelesen
  const firstImport = !conv;
  conv ??= store.createConversation({ channel: "linkedin", threadKey: key, contactId, name, address: profileUrl, threadUrl: summary.url });
  store.updateConversation(conv.id, {
    remote_preview: `${summary.preview}|${summary.timeLabel}`,
    // Bild aus der Listenzeile zuerst: die Gesprächsseite zeigt daneben die ganze Liste, ihr erstes Bild gehört oft zu einer anderen Person
    ...(summary.avatarUrl || thread.avatarUrl ? { avatar_url: summary.avatarUrl || thread.avatarUrl } : {}),
    counterpart_name: name || conv.counterpart_name,
    ...(profileUrl && (!conv.counterpart_address || (conv.counterpart_address !== profileUrl && conv.counterpart_address.toLowerCase() === profileUrl.toLowerCase())) ? { counterpart_address: profileUrl } : {}),
    ...(contactId && !conv.contact_id ? { contact_id: contactId } : {}),
    ...(!conv.thread_url ? { thread_url: summary.url } : {}),
  });

  const me = myName.trim().toLowerCase();
  const them = name.trim().toLowerCase();
  const seen = new Map<string, number>();
  let newIn = 0;
  let lastNewIn: Date | null = null;
  let prevAt: Date | null = null;
  for (const m of thread.messages) {
    const sender = m.sender.trim();
    const s = sender.toLowerCase();
    const mine = me ? s === me || (s !== them && !!them && s !== "") : !!them && s !== them;
    // Reihenfolge wie auf der Seite beibehalten, auch wenn die Zeitangaben grob sind
    let at = parseLiTime(m.dayLabel, m.timeLabel, now);
    if (prevAt && at < prevAt) at = new Date(prevAt);
    prevAt = at;
    const base = `${sender}|${store.sqlTime(at).slice(0, 16)}|${m.text}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const isNew = store.addMessage(conv.id, {
      externalId: `li:${summary.threadId}${store.acctSuffix()}:${store.sha(`${base}|${n}`)}`,
      direction: mine ? "out" : "in",
      senderName: sender || (mine ? myName : name),
      senderAddress: mine ? null : profileUrl,
      body: m.text,
      at,
      historic: historic || (firstImport && now.getTime() - at.getTime() > 2 * 86400_000),
    });
    // Reaktionen laut LinkedIn übernehmen (nur wenn das Lesen sie geliefert hat)
    if (m.reactions) {
      const id = store.messageIdByExternal(`li:${summary.threadId}${store.acctSuffix()}:${store.sha(`${base}|${n}`)}`);
      if (id) store.replaceReactions(id, { me: m.reactions.filter((r) => r.mine).map((r) => r.emoji), them: m.reactions.filter((r) => !r.mine).map((r) => r.emoji) });
    }
    if (isNew && !mine) {
      newIn++;
      lastNewIn = at;
    }
  }
  // erst nach dem Einlesen: eine neue letzte Nachricht setzt „Gesehen“ zurück, danach zählt, was LinkedIn jetzt zeigt
  store.updateConversation(conv.id, { out_seen: thread.seen ? 1 : 0 });
  const cid = contactId ?? conv.contact_id;
  if (lastNewIn && cid) stopSequencesForReply(cid, "Antwort auf LinkedIn (Inbox)", lastNewIn);
  return newIn;
}

/** Tag für das Tageslimit der Unterhaltungs-Abrufe: bei Nachtschichten die ganze Schicht (siehe limitDayKey). */
const localDay = (d = new Date()): string => limitDayKey(getLimits(), d);


/**
 * Ein Abruf. Öffnet nur geänderte Unterhaltungen. `onDanger` pausiert den Planer bei Warnzeichen.
 * `delayMs` (Pause zwischen zwei Unterhaltungen) ist nur für Tests verstellbar.
 */
export async function syncLinkedIn(opts: { onDanger: (reason: string) => void; delayMs?: [number, number] }): Promise<{ imported: number; opened: number; backlog: number }> {
  const status = store.syncStatus().linkedin;
  const today = localDay();
  let opensToday = status.opensToday.day === today ? status.opensToday.n : 0;
  const myName = getAccountSetting("linkedinName", "");

  // bekannte Unterhaltungen (Name → ID), damit beim Einlesen der Liste nicht jede erneut angeklickt werden muss
  const known = new Map<string, string>();
  for (const c of db.prepare("SELECT thread_key, counterpart_name FROM inbox_conversations WHERE channel = 'linkedin' AND account_id = ? AND thread_key LIKE 'li:%' AND thread_key NOT LIKE 'li:contact:%'").all(currentAccountId()) as { thread_key: string; counterpart_name: string }[]) {
    const k = store.cleanName(c.counterpart_name).toLowerCase();
    known.set(k, known.has(k) ? "" : store.liThreadId(c.thread_key)); // doppelte Namen: nicht eindeutig, dann klicken
  }
  for (const [k, v] of known) if (!v) known.delete(k);
  const list = await li.readConversationList(1000, known);
  if ("danger" in list) {
    opts.onDanger(list.danger);
    throw new Error(list.danger);
  }
  const firstRun = !status.lastOk;
  const changed = list.filter((s) => store.conversationByKey(store.liThreadKey(s.threadId))?.remote_preview !== `${s.preview}|${s.timeLabel}`);
  // Profilbilder aus der Liste auch für unveränderte Unterhaltungen auffrischen (ohne sie zu öffnen)
  for (const s of list) {
    const c = s.avatarUrl ? store.conversationByKey(store.liThreadKey(s.threadId)) : undefined;
    if (c && s.avatarUrl && c.avatar_url !== s.avatarUrl) store.updateConversation(c.id, { avatar_url: s.avatarUrl });
  }
  // neue Unterhaltungen (Erstimport) dürfen in größerer Zahl, geänderte bekannte nur wenige
  const fresh = changed.filter((s) => !store.conversationByKey(store.liThreadKey(s.threadId)));
  const changedKnown = changed.filter((s) => store.conversationByKey(store.liThreadKey(s.threadId)));
  const todo = [...fresh.slice(0, LI_MAX_NEW_PER_RUN), ...changedKnown.slice(0, LI_MAX_OPENS_PER_RUN)].slice(0, Math.max(0, LI_MAX_OPENS_PER_DAY - opensToday));

  let imported = 0, opened = 0;
  const [dmin, dmax] = opts.delayMs ?? [3_000, 7_000];
  for (const s of todo) {
    if (opened) await sleep(dmin + Math.random() * (dmax - dmin));
    const t = await li.readThread(s.url);
    opened++;
    opensToday++;
    store.setSyncStatus("linkedin", { opensToday: { day: today, n: opensToday } });
    if ("danger" in t) {
      opts.onDanger(t.danger);
      throw new Error(t.danger);
    }
    imported += importThread(s, t, myName, new Date(), firstRun);
  }
  // so viele neue Unterhaltungen stehen noch zum Erstimport aus (dann zeitnah weitermachen)
  return { imported, opened, backlog: Math.max(0, fresh.length - LI_MAX_NEW_PER_RUN) + li.listLeftover() };
}
