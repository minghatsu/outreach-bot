import { db, logAction } from "../db.ts";
import type { Contact, FinderResult } from "../types.ts";
import { ProviderStopError, providerFromEnv, sleep, type FinderProvider } from "./providers.ts";

db.exec(`
CREATE TABLE IF NOT EXISTS finder_results (
  id INTEGER PRIMARY KEY,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  email TEXT,
  score INTEGER,
  status TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_finder_contact ON finder_results(contact_id);
`);

let override: FinderProvider | null = null;
/** Nur für Tests: Anbieter ersetzen. */
export function setProvider(p: FinderProvider | null): void { override = p; }
export function currentProvider(): FinderProvider | null { return override ?? providerFromEnv(); }

/** Mindestwert, ab dem eine gefundene Adresse beim Kontakt eingetragen wird. */
export function parseMinScore(v: string | undefined): number {
  const n = v === undefined || v.trim() === "" ? NaN : Number(v);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 50;
}
export const MIN_SCORE = parseMinScore(process.env.FINDER_MIN_SCORE);

/** Sucht die E-Mail-Adresse eines Kontakts. Gibt null zurück, wenn nichts Brauchbares gefunden wurde. */
export async function findEmail(contact: Contact): Promise<string | null> {
  const r = await findDetailed(contact);
  return r.email && (r.score ?? 100) >= MIN_SCORE ? r.email : null;
}

export async function findDetailed(contact: Contact, signal?: AbortSignal): Promise<FinderResult> {
  const p = currentProvider();
  if (!p) throw new ProviderStopError("Kein E-Mail-Finder eingerichtet: Schlüssel unter Einstellungen, Zugänge eintragen");
  return p.find(contact, signal);
}

/** Sucht, speichert das Ergebnis und trägt die Adresse beim Kontakt ein, falls dort noch keine steht. */
export async function findAndStore(contact: Contact, signal?: AbortSignal): Promise<FinderResult & { saved: boolean }> {
  const r = await findDetailed(contact, signal);
  db.prepare("INSERT INTO finder_results (contact_id, provider, email, score, status) VALUES (?, ?, ?, ?, ?)")
    .run(contact.id, r.provider, r.email, r.score, r.status);
  let saved = false;
  if (r.email && (r.score ?? 100) >= MIN_SCORE) {
    saved = Number(db.prepare("UPDATE contacts SET email = ? WHERE id = ? AND (email IS NULL OR email = '')")
      .run(r.email.toLowerCase(), contact.id).changes) > 0;
  }
  logAction("find_email", !!r.email, r.email ? `${r.email} (${r.status})` : r.status, contact.id);
  return { ...r, saved };
}

// ---- Massen-Suche (läuft im Hintergrund, ein Auftrag zur Zeit) ----

export interface BulkJob {
  running: boolean;
  total: number;
  done: number;
  found: number;
  saved: number;
  /** Kontakte, bei denen die Abfrage selbst scheiterte (z. B. keine Internetverbindung). */
  failed: number;
  lastFailure: string | null;
  error: string | null;
  startedAt: string | null;
}

const job: BulkJob = { running: false, total: 0, done: 0, found: 0, saved: 0, failed: 0, lastFailure: null, error: null, startedAt: null };
let abort: AbortController | null = null;

export function bulkStatus(): BulkJob { return { ...job }; }
/** Bricht die Massen-Suche sofort ab, auch mitten in einer laufenden Abfrage. */
export function cancelBulk(): void { abort?.abort(); }

/**
 * Kontakte ohne E-Mail, die noch nicht erfolglos gesucht wurden (bei retry auch die).
 * "missing_data" zählt nicht als Suche: Ergänzt man später die Firma, ist der Kontakt wieder dabei.
 */
export function contactsMissingEmail(retry = false): Contact[] {
  return db.prepare(
    `SELECT * FROM contacts c WHERE (c.email IS NULL OR c.email = '')
     ${retry ? "" : "AND NOT EXISTS (SELECT 1 FROM finder_results f WHERE f.contact_id = c.id AND f.status <> 'missing_data')"}
     ORDER BY c.id`).all() as unknown as Contact[];
}

export function startBulk(contacts: Contact[], opts: { delayMs?: number; max?: number } = {}): BulkJob {
  if (job.running) throw new Error("Es läuft schon eine Suche. Bitte warte, bis sie fertig ist.");
  if (!currentProvider()) throw new Error("Für die Suche nach E-Mail-Adressen fehlt der Zugang. Bitte trage ihn unter Einstellungen → Zugänge ein.");
  const list = contacts.filter((c) => !c.email).slice(0, opts.max ?? Infinity);
  Object.assign(job, { running: true, total: list.length, done: 0, found: 0, saved: 0, failed: 0, lastFailure: null, error: null,
    startedAt: new Date().toISOString() });
  const ac = new AbortController();
  abort = ac;
  const delay = opts.delayMs ?? 1500;
  void (async () => {
    try {
      for (const c of list) {
        if (ac.signal.aborted) { job.error = "Abgebrochen"; break; }
        try {
          const r = await findAndStore(c, ac.signal);
          if (r.email) job.found++;
          if (r.saved) job.saved++;
        } catch (e) {
          if (ac.signal.aborted) { job.error = "Abgebrochen"; break; }
          if (e instanceof ProviderStopError) { job.error = e.message; break; }
          job.failed++;
          job.lastFailure = (e as Error).message;
          logAction("find_email", false, (e as Error).message, c.id);
        }
        job.done++;
        if (delay) await sleep(delay, ac.signal).catch(() => {});
      }
    } catch (e) {
      job.error = (e as Error).message;
    } finally {
      job.running = false;
      abort = null;
    }
  })();
  return bulkStatus();
}

export function lastResults(limit = 200) {
  return db.prepare(
    `SELECT f.*, c.first_name, c.last_name, c.company, c.email AS contact_email FROM finder_results f
     JOIN contacts c ON c.id = f.contact_id ORDER BY f.id DESC LIMIT ?`).all(limit);
}
