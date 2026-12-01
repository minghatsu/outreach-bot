/**
 * Zeitplan für den automatischen Import:
 * - E-Mail alle 10 Minuten (alle Postfächer, Posteingang und Gesendet)
 * - LinkedIn kurz nach dem Start, danach alle 30–50 Minuten, rund um die Uhr, nicht nach einer Warnung von LinkedIn (von Hand pausiert ist ok)
 */
import { db, getSetting, setSetting } from "../db.ts";
import { isPaused, pause } from "../engine.ts";
import { loadAccounts } from "../email/accounts.ts";
import { syncEmail } from "./email-sync.ts";
import { syncLinkedIn } from "./linkedin-sync.ts";
import * as li from "../linkedin.ts";
import * as store from "./store.ts";
import { enrichOne, nextEnrichDelayMs } from "./profile.ts";

const EMAIL_EVERY_MS = 5 * 60_000;
const LI_MIN_MS = 30 * 60_000;
const LI_MAX_MS = 50 * 60_000;
/** Manuell angestoßener LinkedIn-Abruf frühestens 15 Minuten nach dem letzten. */
export const LI_MANUAL_GAP_MS = 15 * 60_000;

export interface InboxSettings {
  email: boolean;
  linkedin: boolean;
}

export function inboxSettings(): InboxSettings {
  return { email: true, linkedin: true, ...getSetting<Partial<InboxSettings>>("inboxSettings", {}) };
}

let emailRunning = false;
let liRunning = false;

export async function runEmailSync(): Promise<{ imported: number }> {
  if (emailRunning) throw new Error("E-Mail-Abruf läuft bereits");
  if (!loadAccounts().length) throw new Error("Kein E-Mail-Postfach eingerichtet");
  emailRunning = true;
  const started = new Date().toISOString();
  store.setSyncStatus("email", { lastRun: started });
  try {
    const r = await syncEmail();
    store.setSyncStatus("email", {
      lastOk: r.errors.length ? store.syncStatus().email.lastOk : started,
      error: r.errors.length ? r.errors.slice(0, 3).join(" · ").slice(0, 500) : null,
      imported: store.syncStatus().email.imported + r.imported,
    });
    if (r.errors.length) console.error(`[Inbox/E-Mail] ${r.errors.length} Fehler:\n  ${r.errors.join("\n  ")}`);
    return { imported: r.imported };
  } catch (e) {
    store.setSyncStatus("email", { error: (e as Error).message.slice(0, 500) });
    throw e;
  } finally {
    emailRunning = false;
  }
}

/** Nach einem Fehler früher erneut versuchen (höchstens dreimal hintereinander), sonst im normalen Abstand. */
const LI_RETRY_MS = 20 * 60_000;
let liFailStreak = 0;

function scheduleNextLinkedIn(from = Date.now(), failed = false, backlog = false) {
  liFailStreak = failed ? liFailStreak + 1 : 0;
  const wait = backlog ? 10 * 60_000 : failed && liFailStreak <= 3 ? LI_RETRY_MS : LI_MIN_MS + Math.random() * (LI_MAX_MS - LI_MIN_MS);
  const next = new Date(from + wait);
  store.setSyncStatus("linkedin", { nextRun: next.toISOString() });
  return next.getTime();
}

export const MANUAL_PAUSE = "Manuell pausiert";

/** Warum der LinkedIn-Abruf gerade nicht laufen darf (oder null). */
export function linkedInBlocker(_now = new Date()): string | null {
  if (!inboxSettings().linkedin) return "LinkedIn-Import ist ausgeschaltet";
  const p = isPaused();
  // Von Hand pausiert heißt: der Planer schickt nichts von selbst. Lesen und deine eigenen Antworten gehen weiter.
  // Bei einer Warnung von LinkedIn (Prüfung, Limit) bleibt auch das Lesen aus.
  if (p.paused && p.reason !== MANUAL_PAUSE) return `Planer pausiert${p.reason ? `: ${p.reason}` : ""}`;
  // Uhrzeit und Arbeitstage gelten nur für den Planer, nicht für den Abruf der Inbox (Wunsch von Sascha)
  return null;
}

export async function runLinkedInSync({ manual = false } = {}): Promise<{ imported: number; opened: number; backlog: number }> {
  const block = linkedInBlocker();
  if (block) throw new Error(`LinkedIn-Abruf nicht möglich: ${block}`);
  if (liRunning) throw new Error("LinkedIn-Abruf läuft bereits");
  const last = store.syncStatus().linkedin.lastRun;
  if (manual && last && Date.now() - new Date(last).getTime() < LI_MANUAL_GAP_MS) {
    throw new Error("LinkedIn wurde gerade erst abgerufen. Zum Schutz deines Kontos frühestens 15 Minuten später erneut.");
  }
  liRunning = true;
  let ok = false;
  let backlog = false;
  const started = new Date().toISOString();
  try {
    // nicht angemeldet: gar nicht erst LinkedIn öffnen (das wäre sonst eine Warnung und pausiert den Planer)
    if ((await li.sessionStatus()).loggedIn === false) {
      throw new Error("Nicht bei LinkedIn angemeldet. Bitte in den Einstellungen anmelden.");
    }
    store.setSyncStatus("linkedin", { lastRun: started });
    const r = await syncLinkedIn({ onDanger: (reason) => pause(reason) });
    store.setSyncStatus("linkedin", { lastOk: started, error: null, imported: store.syncStatus().linkedin.imported + r.imported });
    ok = true;
    backlog = r.backlog > 0;
    return r;
  } catch (e) {
    store.setSyncStatus("linkedin", { error: (e as Error).message.slice(0, 500) });
    throw e;
  } finally {
    liRunning = false;
    scheduleNextLinkedIn(Date.now(), !ok, backlog);
  }
}

let started = false;
let timer: NodeJS.Timeout | null = null;

export function startInboxSync(): void {
  if (started) return;
  started = true;
  try {
    // einmalig: erfolglose Profilabrufe (kleingeschriebene Kennungen) zurücksetzen
    if (!getSetting<boolean>("enrichReset2", false)) { db.prepare("UPDATE contacts SET enriched_at = '', enrich_tries = 0 WHERE headline = ''").run(); setSetting("enrichReset2", true); }
    // einmalig: ohne Scrollen gelesene Profile (falsche Position, keine Firma) noch einmal abrufen
    if (!getSetting<boolean>("enrichReset3", false)) { db.prepare("UPDATE contacts SET enriched_at = '', enrich_tries = 0, headline = '', position = '' WHERE headline != ''").run(); setSetting("enrichReset3", true); }
    if (!getSetting<boolean>("enrichReset4", false)) { db.prepare("UPDATE contacts SET enriched_at = '', enrich_tries = 0, headline = '', position = '', region = '' WHERE headline != ''").run(); setSetting("enrichReset4", true); }
    if (!getSetting<boolean>("enrichReset5", false)) { db.prepare("UPDATE contacts SET enriched_at = '', enrich_tries = 0, headline = '', position = '', region = '' WHERE headline != ''").run(); setSetting("enrichReset5", true); }
    if (!getSetting<boolean>("enrichReset6", false)) { db.prepare("UPDATE contacts SET enriched_at = '', enrich_tries = 0, headline = '', position = '', company = '' WHERE headline != '' AND (company = '' OR company LIKE 'Vollzeit%' OR company LIKE 'Teilzeit%' OR company LIKE 'Selbst%')").run(); setSetting("enrichReset6", true); }
    if (!getSetting<boolean>("enrichReset7", false)) { db.prepare("UPDATE contacts SET enriched_at = '', enrich_tries = 0, headline = '', position = '', company = '' WHERE headline != ''").run(); setSetting("enrichReset7", true); }
    store.backfillContacts(); store.purgeSharedAvatars();
  } catch { /* nicht kritisch */ }
  let nextEmail = Date.now() + 30_000;
  // Erster LinkedIn-Abruf kurz nach dem Start (45–90 Sekunden), damit nach einem Update nicht zwei Stunden
  // nichts passiert. War der letzte Abruf vor weniger als 30 Minuten (z. B. mehrere Neustarts hintereinander),
  // gilt wieder der normale Abstand.
  const st = store.syncStatus().linkedin;
  const lastRun = st.lastRun;
  // nach einem fehlgeschlagenen Lauf gilt keine Wartezeit, dann wird sofort neu versucht
  const age = lastRun ? Date.now() - new Date(lastRun).getTime() : Infinity;
  // nach einem Fehler höchstens alle 30 Minuten erneut versuchen (nie in einer Schleife), sonst nach 30 Minuten Ruhe wie gehabt
  // nach einem Fehler gilt nur der kurze Abstand (20 Minuten seit dem letzten Versuch), nach Erfolg 10 Minuten Ruhe
  const recent = lastRun && age < 10 * 60_000;
  let nextLi = st.error && lastRun
    ? Math.max(Date.now() + 45_000, new Date(lastRun).getTime() + LI_RETRY_MS) + Math.random() * 45_000
    : recent
      ? Date.now() + LI_MIN_MS + Math.random() * (LI_MAX_MS - LI_MIN_MS)
      : Date.now() + 45_000 + Math.random() * 45_000;
  store.setSyncStatus("linkedin", { nextRun: new Date(nextLi).toISOString() });
  let nextEnrich = Date.now() + 20 * 60_000;
  const tick = async () => {
    try {
      const now = Date.now();
      if (now >= nextEmail) {
        nextEmail = now + EMAIL_EVERY_MS;
        if (inboxSettings().email && loadAccounts().length) {
          await runEmailSync().catch((e) => console.error("[Inbox/E-Mail]", (e as Error).message));
        }
      }
      // Profildaten der Gesprächspartner nachholen: ein Profil alle 5–10 Minuten, nie während eines Abrufs
      if (now >= nextEnrich && !liRunning && !linkedInBlocker()) {
        nextEnrich = now + nextEnrichDelayMs();
        await enrichOne().catch((e) => console.error("[Inbox/Profil]", (e as Error).message));
      }
      // ein manueller Abruf verschiebt den nächsten geplanten
      const planned = store.syncStatus().linkedin.nextRun;
      if (planned) nextLi = Math.max(nextLi, new Date(planned).getTime());
      if (now >= nextLi) {
        if (linkedInBlocker()) {
          // später erneut prüfen, ohne Zähler zu verändern
          nextLi = now + 10 * 60_000;
        } else {
          await runLinkedInSync().catch((e) => console.error("[Inbox/LinkedIn]", (e as Error).message));
          nextLi = new Date(store.syncStatus().linkedin.nextRun ?? now + LI_MIN_MS).getTime();
        }
      }
    } catch (e) {
      console.error("[Inbox]", (e as Error).message);
    } finally {
      if (started) timer = setTimeout(() => void tick(), 60_000);
    }
  };
  timer = setTimeout(() => void tick(), 5_000);
}

export function stopInboxSync(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  started = false;
}
