/**
 * Postausgang: jede Mail wartet kurz (Rückgängig), oder bis zum geplanten Zeitpunkt, und geht dann vom Planer raus.
 * Serienmails sind einzelne Mails mit Abstand. Die fertigen Nachrichten liegen als .eml im Datenordner,
 * damit geplante Mails auch nach einem Neustart oder Update noch rausgehen.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DATA_DIR, db } from "../db.ts";
import { loadAccounts } from "../email/accounts.ts";
import { isUnsubscribed } from "../email.ts";
import { blockReasonForEmail } from "../blocklist/store.ts";
import * as im from "./imap.ts";

db.exec(`CREATE TABLE IF NOT EXISTS mail_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, recipients TEXT NOT NULL, subject TEXT NOT NULL DEFAULT '',
  envelope TEXT NOT NULL, send_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'queued', error TEXT,
  batch TEXT, created INTEGER NOT NULL, done_at INTEGER)`);
try { db.exec("ALTER TABLE mail_outbox ADD COLUMN reply_to TEXT"); } catch { /* Spalte gibt es schon */ }
const DIR = () => path.join(DATA_DIR, "mail-outbox");
const file = (id: number) => path.join(DIR(), `${id}.eml`);

/** Ersetzt das Date-Kopfzeile der fertigen Mail durch die aktuelle Zeit. */
export function withNowDate(raw: Buffer, now = new Date()): Buffer {
  const i = raw.indexOf("\r\n\r\n");
  const head = raw.subarray(0, i < 0 ? raw.length : i).toString("latin1");
  const rest = raw.subarray(i < 0 ? raw.length : i);
  const h = head.replace(/^Date:[^\r\n]*(\r?\n[ \t][^\r\n]*)*/im, `Date: ${now.toUTCString().replace("GMT", "+0000")}`);
  return Buffer.concat([Buffer.from(h, "latin1"), rest]);
}

export interface OutboxRow { id: number; account: string; recipients: string; subject: string; send_at: number; status: string; error: string | null; batch: string | null; created: number; done_at: number | null }

export function enqueue(account: string, m: im.OutMail, raw: Buffer, sendAt: number, batch: string | null = null, replyTo: { folder: string; uid: number } | null = null): number {
  mkdirSync(DIR(), { recursive: true });
  const r = db.prepare("INSERT INTO mail_outbox (account, recipients, subject, envelope, send_at, batch, created, reply_to) VALUES (?,?,?,?,?,?,?,?)")
    .run(account, im.envelopeOf(m).join(", "), m.subject, JSON.stringify(im.envelopeOf(m)), sendAt, batch, Date.now(), replyTo ? JSON.stringify(replyTo) : null);
  const id = Number(r.lastInsertRowid);
  writeFileSync(file(id), raw);
  return id;
}

export const list = (): OutboxRow[] =>
  db.prepare(`SELECT id, account, recipients, subject, send_at, status, error, batch, created, done_at FROM mail_outbox
    WHERE status IN ('queued','sending','failed') OR done_at > ? ORDER BY CASE WHEN status='queued' THEN 0 ELSE 1 END, send_at LIMIT 300`)
    .all(Date.now() - 24 * 3600_000) as unknown as OutboxRow[];

export function cancel(id: number, batch = false): number {
  const row = db.prepare("SELECT batch FROM mail_outbox WHERE id = ?").get(id) as { batch: string | null } | undefined;
  const ids = (batch && row?.batch
    ? db.prepare("SELECT id FROM mail_outbox WHERE batch = ? AND status = 'queued'").all(row.batch)
    : db.prepare("SELECT id FROM mail_outbox WHERE id = ? AND status = 'queued'").all(id)) as { id: number }[];
  for (const { id: i } of ids) {
    db.prepare("UPDATE mail_outbox SET status='canceled', done_at=? WHERE id=? AND status='queued'").run(Date.now(), i);
    rmSync(file(i), { force: true });
  }
  return ids.length;
}

export function sendNow(id: number): boolean {
  db.prepare("UPDATE mail_outbox SET status='queued', error=NULL WHERE id=? AND status='failed'").run(id);
  return db.prepare("UPDATE mail_outbox SET send_at=? WHERE id=? AND status='queued'").run(Date.now(), id).changes > 0;
}

/** Sendezeit einer noch wartenden Mail ändern. Gesendet wird frühestens in 2 Sekunden. */
export function reschedule(id: number, sendAt: number, now = Date.now()): boolean {
  if (!Number.isFinite(sendAt) || sendAt > now + 366 * 86400_000) throw new Error("Die Uhrzeit zum Senden ist nicht gültig. Bitte wähle sie noch einmal.");
  return db.prepare("UPDATE mail_outbox SET send_at=? WHERE id=? AND status='queued'").run(Math.max(sendAt, now + 2000), id).changes > 0;
}

/**
 * Datenschutz: Entfernt alle Mails an diese Adresse aus der Warteschlange samt der gespeicherten Mail-Datei
 * (auch noch wartende: sie gehen danach nicht mehr raus). Gibt die Zahl entfernter Einträge zurück.
 */
export function purgeForEmail(email: string): number {
  const e = email.trim().toLowerCase();
  if (!e) return 0;
  const rows = db.prepare("SELECT id, envelope FROM mail_outbox WHERE status != 'sending'").all() as { id: number; envelope: string }[];
  let n = 0;
  for (const r of rows) {
    let to: string[] = [];
    try { to = (JSON.parse(r.envelope) as string[]).map((a) => String(a).trim().toLowerCase()); } catch { /* unlesbar: bleibt */ }
    if (!to.includes(e)) continue;
    db.prepare("DELETE FROM mail_outbox WHERE id = ?").run(r.id);
    rmSync(file(r.id), { force: true });
    n++;
  }
  return n;
}

/** Datenminimierung: erledigte Einträge nach 30 Tagen entfernen, ebenso liegen gebliebene Mail-Dateien abgebrochener oder gescheiterter Mails. */
export function pruneOutbox(now = Date.now()): number {
  const old = now - 30 * 86400_000;
  const rows = db.prepare("SELECT id FROM mail_outbox WHERE status IN ('sent','canceled','failed') AND COALESCE(done_at, created) < ?").all(old) as { id: number }[];
  for (const r of rows) {
    db.prepare("DELETE FROM mail_outbox WHERE id = ?").run(r.id);
    rmSync(file(r.id), { force: true });
  }
  try {
    for (const f of readdirSync(DIR())) {
      const m = /^(\d+)\.eml$/.exec(f);
      if (!m) continue;
      const row = db.prepare("SELECT status FROM mail_outbox WHERE id = ?").get(Number(m[1])) as { status: string } | undefined;
      if (!row || row.status === "sent" || row.status === "canceled") rmSync(path.join(DIR(), f), { force: true });
    }
  } catch { /* Ordner gibt es noch nicht */ }
  return rows.length;
}

let busy = false;
/** Schickt, was fällig ist (nacheinander). Gibt die Zahl gesendeter Mails zurück. */
export async function processDue(now = Date.now()): Promise<number> {
  if (busy) return 0;
  busy = true;
  let n = 0;
  try {
    for (;;) {
      const row = db.prepare("SELECT * FROM mail_outbox WHERE status='queued' AND send_at <= ? ORDER BY send_at, id LIMIT 1").get(now) as unknown as (OutboxRow & { envelope: string; reply_to: string | null }) | undefined;
      if (!row) break;
      // Jede Mail (Serie, direkt, zeitversetzt) prüft die Sperrliste erst beim Senden, damit auch ein späterer Eintrag noch greift
      let blockedTo: string | null | undefined = null;
      try { blockedTo = (JSON.parse(row.envelope) as string[]).map((a) => blockReasonForEmail(a)).find(Boolean); } catch { /* unlesbarer Umschlag: normal weiter, der Versand meldet den Fehler */ }
      if (blockedTo) {
        db.prepare("UPDATE mail_outbox SET status='canceled', error=?, done_at=? WHERE id=?").run(`Gesperrt: ${blockedTo}`, Date.now(), row.id);
        rmSync(file(row.id), { force: true });
        continue;
      }
      db.prepare("UPDATE mail_outbox SET status='sending' WHERE id=?").run(row.id);
      try {
        const a = loadAccounts().find((x) => x.user === row.account);
        if (!a) throw new Error("Das Postfach dieser Mail gibt es nicht mehr. Bitte lege es unter Einstellungen → E-Mail-Postfächer neu an.");
        // Datum erst jetzt setzen, nicht beim Planen
        const raw = withNowDate(readFileSync(file(row.id)));
        const r = await im.deliverRaw(a, raw, JSON.parse(row.envelope));
        db.prepare("UPDATE mail_outbox SET status='sent', done_at=?, error=? WHERE id=?").run(Date.now(), r.savedCopy ? null : "Gesendet, aber die Kopie konnte nicht in „Gesendet“ gespeichert werden", row.id);
        if (row.reply_to) {
          const rt = JSON.parse(row.reply_to) as { folder: string; uid: number };
          await im.setFlags(a, rt.folder, [rt.uid], ["\\Answered"], []).catch(() => {});
        }
        rmSync(file(row.id), { force: true });
        n++;
      } catch (e) {
        db.prepare("UPDATE mail_outbox SET status='failed', error=?, done_at=? WHERE id=?").run(String((e as Error).message).slice(0, 300), Date.now(), row.id);
      }
    }
  } finally {
    busy = false;
  }
  return n;
}

let timer: NodeJS.Timeout | null = null;
export function startOutbox(): void {
  if (timer) return;
  // nach einem Absturz mitten im Senden: nicht blind noch einmal senden
  db.prepare("UPDATE mail_outbox SET status='failed', error='Unterbrochen (Programm wurde beendet), bitte prüfen ob die Mail rausging', done_at=? WHERE status='sending'").run(Date.now());
  timer = setInterval(() => void processDue().catch(() => {}), 5000);
  timer.unref();
}

// ---- Serienmail ----
export interface Recipient { email: string; name?: string; vorname?: string; nachname?: string; firma?: string }

/** Liest Empfänger aus Text: je Zeile "mail", "Name <mail>" oder CSV "mail;Vorname;Nachname;Firma". */
export function parseRecipientLines(text: string): Recipient[] {
  const seen = new Set<string>();
  const out: Recipient[] = [];
  for (const line of text.split(/\r?\n/)) {
    const l = line.trim();
    if (!l) continue;
    let r: Recipient | null = null;
    const angle = l.match(/^(.*?)\s*<([^<>\s]+@[^<>\s]+)>\s*$/);
    if (angle) {
      const name = angle[1].replace(/^"|"$/g, "").trim();
      const [v, ...rest] = name.split(/\s+/);
      r = { email: angle[2], name, vorname: v ?? "", nachname: rest.join(" ") };
    } else {
      const cols = l.split(/[;\t,]/).map((x) => x.trim());
      const i = cols.findIndex((c) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c));
      if (i >= 0) {
        const others = cols.filter((_, k) => k !== i);
        r = { email: cols[i], vorname: others[0] ?? "", nachname: others[1] ?? "", firma: others[2] ?? "" };
        r.name = `${r.vorname} ${r.nachname}`.trim();
      }
    }
    if (!r) throw new Error(`In dieser Zeile fehlt eine E-Mail-Adresse: ${l.slice(0, 60)}. Bitte ergänze sie oder lösche die Zeile.`);
    const key = r.email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

export function fill(tpl: string, r: Recipient): string {
  const v: Record<string, string> = { vorname: r.vorname ?? "", nachname: r.nachname ?? "", name: r.name ?? "", firma: r.firma ?? "", "e-mail": r.email, email: r.email };
  return tpl.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, k: string) => v[k.toLowerCase()] ?? "");
}

export async function enqueueBulk(a: ReturnType<typeof loadAccounts>[number], base: im.OutMail, recipients: Recipient[], startAt: number, intervalSec: number): Promise<{ queued: number; skipped: number; batch: string }> {
  if (recipients.length > 500) throw new Error("Das sind zu viele Empfänger. Bitte schicke höchstens 500 pro Serienmail und teile die Liste auf.");
  const batch = `b${Date.now().toString(36)}`;
  const gap = Math.max(2, Math.min(3600, intervalSec)) * 1000;
  let queued = 0, skipped = 0;
  for (const r of recipients) {
    if (isUnsubscribed(r.email) || blockReasonForEmail(r.email)) { skipped++; continue; }
    const m: im.OutMail = { ...base, to: [r.name ? `"${r.name.replace(/"/g, "'")}" <${r.email}>` : r.email], cc: [], bcc: [], subject: fill(base.subject, r), text: fill(base.text, r) };
    enqueue(a.user, m, await im.buildRaw(a, m), startAt + queued * gap, batch);
    queued++;
  }
  return { queued, skipped, batch };
}
