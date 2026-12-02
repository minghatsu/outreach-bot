/**
 * Zeitversetzt senden: Antworten (LinkedIn und E-Mail) für später planen.
 * Der Auftrag liegt in der Datenbank, nicht im Speicher, und geht deshalb auch nach einem Neustart oder Update raus.
 * LinkedIn sendet nur im Rahmen von Arbeitszeit, Tageslimit und Planer-Stopp; sonst wartet die Nachricht mit sichtbarem Grund.
 */
import { db } from "../db.ts";
import { withAccount, currentAccountId } from "../scope.ts";
import { getLimits, isWorkingTime, randomDelayMs } from "../limits.ts";
import { isPaused } from "../engine.ts";
import * as store from "./store.ts";
import { blockReasonForScheduled } from "../blocklist/store.ts";
import { sendReply, linkedInReplyBlocker, NotSentError } from "./send.ts";

db.exec(`
CREATE TABLE IF NOT EXISTS inbox_scheduled (
  id INTEGER PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES inbox_conversations(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL DEFAULT 1,
  body TEXT NOT NULL,
  send_at TEXT NOT NULL,                 -- UTC, "YYYY-MM-DD HH:MM:SS"
  status TEXT NOT NULL DEFAULT 'pending', -- pending | sending | sent | failed | cancelled
  reason TEXT,                           -- Wartegrund oder Fehler, für die Anzeige
  attempts INTEGER NOT NULL DEFAULT 0,
  retry_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  done_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sched_due ON inbox_scheduled(status, send_at);
`);

export const MAX_PENDING = 50;
const MAX_TEXT = 8000;
const MAX_AHEAD_MS = 366 * 86_400_000;
const RETRY_MS = 10 * 60_000;
const MAX_ATTEMPTS = 3;

export interface Scheduled {
  id: number;
  conversation_id: number;
  body: string;
  send_at: string;
  status: "pending" | "sending" | "sent" | "failed" | "cancelled";
  reason: string | null;
  attempts: number;
  channel?: string;
  counterpart_name?: string;
}

const sql = (d: Date) => store.sqlTime(d);
/** UTC-Zeit aus der Datenbank als ISO-Text für den Browser. */
export const toIso = (t: string) => `${t.replace(" ", "T")}Z`;

function parseAt(at: unknown, now = new Date()): Date {
  const d = new Date(typeof at === "string" ? at : NaN);
  if (Number.isNaN(d.getTime())) throw new Error("Die Uhrzeit passt nicht. Bitte wähle sie noch einmal.");
  if (d.getTime() < now.getTime() - 60_000) throw new Error("Die gewählte Zeit ist schon vorbei. Bitte wähle eine spätere Zeit.");
  if (d.getTime() > now.getTime() + MAX_AHEAD_MS) throw new Error("Das ist zu weit voraus. Bitte plane höchstens ein Jahr im Voraus.");
  return d;
}
function cleanText(t: unknown): string {
  const s = typeof t === "string" ? t.trim() : "";
  if (!s) throw new Error("Bitte schreibe zuerst einen Text.");
  if (s.length > MAX_TEXT) throw new Error(`Der Text ist zu lang. Bitte kürze ihn auf höchstens ${MAX_TEXT} Zeichen.`);
  return s;
}
function canReplyTo(conv: store.Conversation): void {
  if (conv.channel === "email") {
    if (!conv.counterpart_address) throw new Error("Für diese Person gibt es keine Adresse. Bitte öffne die Unterhaltung und ergänze sie.");
  } else if (!conv.thread_url) throw new Error("Diese Unterhaltung ist noch nicht geladen. Bitte rufe zuerst die Nachrichten ab (Inbox → Abrufen).");
}

export function schedule(conv: store.Conversation, text: unknown, at: unknown, now = new Date()): Scheduled {
  canReplyTo(conv);
  const body = cleanText(text);
  const when = parseAt(at, now);
  const n = (db.prepare("SELECT COUNT(*) AS n FROM inbox_scheduled WHERE status = 'pending' AND account_id = ?").get(conv.account_id) as { n: number }).n;
  if (n >= MAX_PENDING) throw new Error(`Es sind schon ${MAX_PENDING} Nachrichten geplant. Bitte lösche eine, bevor du eine neue planst.`);
  const r = db.prepare("INSERT INTO inbox_scheduled (conversation_id, account_id, body, send_at) VALUES (?, ?, ?, ?)").run(conv.id, conv.account_id, body, sql(when));
  return get(Number(r.lastInsertRowid))!;
}

function get(id: number): Scheduled | undefined {
  return db.prepare("SELECT * FROM inbox_scheduled WHERE id = ?").get(id) as Scheduled | undefined;
}
/** Nur Aufträge des gewählten Kontos: fremde Nummern sind „nicht gefunden“. */
export function getInScope(id: number): Scheduled {
  const s = db.prepare("SELECT * FROM inbox_scheduled WHERE id = ? AND account_id = ?").get(id, currentAccountId()) as Scheduled | undefined;
  if (!s) throw new Error("Diese geplante Nachricht gibt es nicht mehr. Bitte lade die Seite neu.");
  return s;
}

/** Text und/oder Zeit ändern, solange die Nachricht noch nicht unterwegs ist. Ein gescheiterter Auftrag wird damit neu geplant. */
export function update(id: number, patch: { text?: unknown; at?: unknown }, now = new Date()): Scheduled {
  const cur = getInScope(id);
  if (cur.status !== "pending" && cur.status !== "failed") throw new Error(cur.status === "sending" ? "Die Nachricht wird gerade gesendet. Du kannst sie jetzt nicht mehr ändern." : "Diese Nachricht ist schon erledigt. Du kannst sie nicht mehr ändern.");
  const body = patch.text === undefined ? cur.body : cleanText(patch.text);
  // Zeit unverändert (z. B. nur der Text einer überfälligen, wartenden Nachricht): keine Prüfung auf „Vergangenheit“
  if (patch.at === undefined && cur.status === "failed") throw new Error("Bitte wähle eine neue Zeit.");
  const when = patch.at === undefined ? new Date(toIso(cur.send_at)) : parseAt(patch.at, now);
  const r = db.prepare("UPDATE inbox_scheduled SET body = ?, send_at = ?, status = 'pending', reason = NULL, attempts = 0, retry_at = NULL, done_at = NULL WHERE id = ? AND status IN ('pending', 'failed')").run(body, sql(when), id);
  if (!r.changes) throw new Error("Die Nachricht wird gerade gesendet. Du kannst sie jetzt nicht mehr ändern.");
  return get(id)!;
}

export function cancel(id: number): void {
  getInScope(id);
  const r = db.prepare("UPDATE inbox_scheduled SET status = 'cancelled', done_at = datetime('now') WHERE id = ? AND status IN ('pending', 'failed')").run(id);
  if (!r.changes) throw new Error("Die Nachricht wird gerade gesendet oder ist schon weg. Du kannst sie nicht mehr abbrechen.");
}

/** Offene Aufträge des Kontos (wartend, unterwegs, gescheitert), optional nur einer Unterhaltung. */
export function list(convId?: number): Scheduled[] {
  const rows = db.prepare(
    `SELECT s.*, c.channel, c.counterpart_name FROM inbox_scheduled s JOIN inbox_conversations c ON c.id = s.conversation_id
     WHERE s.account_id = ? AND s.status IN ('pending', 'sending', 'failed') ${convId ? "AND s.conversation_id = ?" : ""}
     ORDER BY s.send_at, s.id`,
  ).all(...(convId ? [currentAccountId(), convId] : [currentAccountId()])) as unknown as Scheduled[];
  return rows.map((r) => ({ ...r, counterpart_name: store.cleanName(r.counterpart_name ?? "") }));
}

/** Warum diese LinkedIn-Nachricht jetzt noch wartet (oder null: sie darf raus). */
export function waitReason(conv: store.Conversation, now = new Date()): string | null {
  if (conv.channel === "email") return null;
  // Auch bei „Von Hand pausiert“ wartet Geplantes: es geht von selbst raus, und das soll der Planer-Stopp verhindern (direktes Antworten bleibt erlaubt).
  const p = isPaused();
  if (p.paused) return `Der Planer ist angehalten${p.reason ? `: ${p.reason}` : ""}`;
  const cfg = getLimits();
  if (!isWorkingTime(cfg, now)) return `Wartet auf die Arbeitszeit (${String(cfg.workingHours.start).padStart(2, "0")}–${String(cfg.workingHours.end).padStart(2, "0")} Uhr${cfg.workingHours.end < cfg.workingHours.start ? ", über Mitternacht" : ""})`;
  return linkedInReplyBlocker(conv);
}

// Zwischen zwei geplanten LinkedIn-Nachrichten liegt dieselbe zufällige Pause wie beim Planer.
let liNotBefore = 0;
export const __resetPacing = () => { liNotBefore = 0; };
// Mail: nur wenn die Verbindung gar nicht zustande kam. Bei Zeitüberschreitung kann der Server die Mail schon angenommen haben.
const TRANSIENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ECONNECTION", "EDNS"]);

/** Eine Runde: alle fälligen Aufträge senden, soweit erlaubt. Gibt die Zahl gesendeter Nachrichten zurück. */
export async function runDue(now = new Date()): Promise<number> {
  const due = db.prepare(
    "SELECT * FROM inbox_scheduled WHERE status = 'pending' AND send_at <= ? AND (retry_at IS NULL OR retry_at <= ?) ORDER BY send_at, id",
  ).all(sql(now), sql(now)) as unknown as (Scheduled & { account_id: number })[];
  let sent = 0;
  for (const job of due) {
    await withAccount(job.account_id, async () => {
      const conv = store.getConversationInScope(job.conversation_id);
      if (!conv) { db.prepare("UPDATE inbox_scheduled SET status = 'failed', reason = ? WHERE id = ?").run("Die Unterhaltung gibt es nicht mehr", job.id); return; }
      // Sperrliste gilt im Moment des Sendens, nicht nur beim Planen
      const blocked = blockReasonForScheduled(conv);
      if (blocked) { db.prepare("UPDATE inbox_scheduled SET status = 'failed', reason = ?, done_at = datetime('now') WHERE id = ? AND status = 'pending'").run(`Nicht gesendet: ${blocked}`, job.id); return; }
      const wait = waitReason(conv, now) ?? (conv.channel === "linkedin" && now.getTime() < liNotBefore ? "Kurze Pause zwischen zwei Nachrichten" : null);
      if (wait) { if (job.reason !== wait) db.prepare("UPDATE inbox_scheduled SET reason = ? WHERE id = ? AND status = 'pending'").run(wait, job.id); return; }
      // Auftrag sichern: wer gleichzeitig ändert oder abbricht, kommt nur durch, solange der Status noch 'pending' ist
      // (Text und Zeit müssen noch stimmen: wurde die Nachricht inzwischen geändert, wartet sie bis zur nächsten Runde)
      const claim = db.prepare("UPDATE inbox_scheduled SET status = 'sending', reason = NULL WHERE id = ? AND status = 'pending' AND body = ? AND send_at = ?").run(job.id, job.body, job.send_at);
      if (!claim.changes) return;
      try {
        await sendReply(conv, job.body, "Geplante Antwort aus der Inbox");
        db.prepare("UPDATE inbox_scheduled SET status = 'sent', done_at = datetime('now') WHERE id = ?").run(job.id);
        if (conv.channel === "linkedin") liNotBefore = Math.max(now.getTime(), Date.now()) + randomDelayMs(getLimits());
        sent++;
      } catch (e) {
        const msg = (e as Error).message.slice(0, 300);
        const code = String((e as { code?: unknown }).code ?? "");
        const attempts = job.attempts + 1;
        // Wiederholen nur, wenn sicher nichts rausging (NotSentError, Mail: Verbindung kam gar nicht zustande)
        const retry = attempts < MAX_ATTEMPTS && (e instanceof NotSentError || (conv.channel === "email" && TRANSIENT.has(code)));
        if (retry) db.prepare("UPDATE inbox_scheduled SET status = 'pending', attempts = ?, retry_at = ?, reason = ? WHERE id = ?").run(attempts, sql(new Date(now.getTime() + RETRY_MS)), `Senden hat nicht geklappt, neuer Versuch in 10 Minuten: ${msg}`, job.id);
        else db.prepare("UPDATE inbox_scheduled SET status = 'failed', attempts = ?, reason = ?, done_at = datetime('now') WHERE id = ?").run(attempts, `Nicht gesendet: ${msg}`, job.id);
      }
    });
  }
  return sent;
}

/** Beim Start: was beim Beenden gerade gesendet wurde, kann doppelt rausgehen, wenn wir es wiederholen. Also sichtbar anhalten. */
export function recover(): number {
  return Number(db.prepare("UPDATE inbox_scheduled SET status = 'failed', reason = 'Beim Beenden unterbrochen. Bitte im Verlauf prüfen, ob die Nachricht rausging.' WHERE status = 'sending'").run().changes);
}

let timer: NodeJS.Timeout | null = null;
export function startScheduled(): void {
  if (timer) return;
  recover();
  const tick = async () => {
    try { await runDue(); } catch (e) { console.error("[Geplant]", (e as Error).message); }
    if (timer) timer = setTimeout(() => void tick(), 30_000);
  };
  timer = setTimeout(() => void tick(), 10_000);
}
export function stopScheduled(): void { if (timer) clearTimeout(timer); timer = null; }
