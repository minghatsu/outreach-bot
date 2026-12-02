/**
 * Zeitplan für den automatischen Import:
 * - E-Mail alle 10 Minuten (alle Postfächer, Posteingang und Gesendet)
 * - LinkedIn kurz nach dem Start, danach alle 30–50 Minuten, rund um die Uhr, nicht nach einer Warnung von LinkedIn (von Hand pausiert ist ok)
 */
import { db, getSetting, setSetting } from "../db.ts";
import { MAIN_ACCOUNT, accountKey, currentAccountId, withAccount } from "../scope.ts";
import { isPaused, pause } from "../engine.ts";
import { loadAccounts } from "../email/accounts.ts";
import { syncEmail } from "./email-sync.ts";
import { syncLinkedIn } from "./linkedin-sync.ts";
import * as li from "../linkedin.ts";
import { blockReason } from "../watchdog.ts";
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

/** E-Mail-Schalter gilt für alle (Postfächer sind gemeinsam), der LinkedIn-Schalter je Konto (Hauptkonto: alter Schlüssel). */
export function inboxSettings(): InboxSettings {
  const base = { email: true, linkedin: true, ...getSetting<Partial<InboxSettings>>("inboxSettings", {}) };
  if (currentAccountId() === MAIN_ACCOUNT) return base;
  return { email: base.email, linkedin: getSetting<boolean>(accountKey("inboxLinkedin"), true) };
}
export function saveInboxSettings(next: InboxSettings): void {
  const base = getSetting<Partial<InboxSettings>>("inboxSettings", {});
  if (currentAccountId() === MAIN_ACCOUNT) { setSetting("inboxSettings", { ...base, ...next }); return; }
  setSetting("inboxSettings", { ...base, email: next.email });
  setSetting(accountKey("inboxLinkedin"), next.linkedin);
}

let emailRunning = false;
let liRunning = false;

export async function runEmailSync(): Promise<{ imported: number }> {
  if (emailRunning) throw new Error("Die E-Mails werden gerade schon abgerufen. Bitte warte einen Moment.");
  if (!loadAccounts().length) throw new Error("Es ist noch kein E-Mail-Postfach eingerichtet. Bitte lege eines unter Einstellungen → E-Mail-Postfächer an.");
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
const liFailStreak = new Map<number, number>();

function scheduleNextLinkedIn(from = Date.now(), failed = false, backlog = false) {
  const acc = currentAccountId();
  const streak = failed ? (liFailStreak.get(acc) ?? 0) + 1 : 0;
  liFailStreak.set(acc, streak);
  const wait = backlog ? 10 * 60_000 : failed && streak <= 3 ? LI_RETRY_MS : LI_MIN_MS + Math.random() * (LI_MAX_MS - LI_MIN_MS);
  const next = new Date(from + wait);
  store.setSyncStatus("linkedin", { nextRun: next.toISOString() });
  return next.getTime();
}

export const MANUAL_PAUSE = "Manuell pausiert";

/** Warum der LinkedIn-Abruf gerade nicht laufen darf (oder null). */
export function linkedInBlocker(_now = new Date()): string | null {
  if (!inboxSettings().linkedin) return "LinkedIn-Import ist ausgeschaltet";
  const wd = blockReason("inbox");
  if (wd) return wd;
  const p = isPaused();
  // Von Hand pausiert heißt: der Planer schickt nichts von selbst. Lesen und deine eigenen Antworten gehen weiter.
  // Bei einer Warnung von LinkedIn (Prüfung, Limit) bleibt auch das Lesen aus.
  if (p.paused && p.reason !== MANUAL_PAUSE) return `Der Planer ist angehalten${p.reason ? ` (${p.reason})` : ""}. Bitte schau auf der Übersicht nach dem Grund.`;
  // Uhrzeit und Arbeitstage gelten nur für den Planer, nicht für den Abruf der Inbox (Wunsch von Sascha)
  return null;
}

export async function runLinkedInSync({ manual = false } = {}): Promise<{ imported: number; opened: number; backlog: number }> {
  const block = linkedInBlocker();
  if (block) throw new Error(`Die LinkedIn-Nachrichten lassen sich gerade nicht abrufen: ${block}. Bitte versuche es später noch einmal.`);
  if (liRunning) throw new Error("Die LinkedIn-Nachrichten werden gerade schon abgerufen. Bitte warte einen Moment.");
  const last = store.syncStatus().linkedin.lastRun;
  if (manual && last && Date.now() - new Date(last).getTime() < LI_MANUAL_GAP_MS) {
    throw new Error("LinkedIn wurde gerade erst abgerufen. Zum Schutz deines Kontos geht das erst in 15 Minuten wieder.");
  }
  liRunning = true;
  let ok = false;
  let backlog = false;
  const started = new Date().toISOString();
  try {
    // nicht angemeldet: gar nicht erst LinkedIn öffnen (das wäre sonst eine Warnung und pausiert den Planer)
    // (weitere Konten brauchen eine bestätigte Anmeldung: ohne sie würde ein leerer Browser LinkedIn öffnen)
    const login = (await li.sessionStatus()).loggedIn;
    if (currentAccountId() === MAIN_ACCOUNT ? login === false : login !== true) {
      throw new Error("Du bist nicht bei LinkedIn angemeldet. Bitte melde dich unter Einstellungen an.");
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
  // Jedes Konto hat seinen eigenen Takt für den LinkedIn-Abruf und die Profilanreicherung.
  // Es läuft immer nur ein Abruf (liRunning), also nie zwei Konten gleichzeitig im Browser.
  interface Timing { nextLi: number; nextEnrich: number }
  const timing = new Map<number, Timing>();
  const timingOf = (id: number): Timing => {
    let t = timing.get(id);
    if (!t) {
      // Erster LinkedIn-Abruf kurz nach dem Start (45–90 Sekunden), damit nach einem Update nicht zwei Stunden
      // nichts passiert. War der letzte Abruf vor weniger als 10 Minuten (mehrere Neustarts hintereinander),
      // gilt wieder der normale Abstand; nach einem Fehler früher erneut (nie in einer Schleife).
      const st = withAccount(id, () => store.syncStatus().linkedin);
      const lastRun = st.lastRun;
      const age = lastRun ? Date.now() - new Date(lastRun).getTime() : Infinity;
      const recent = lastRun && age < 10 * 60_000;
      // weitere Konten gestaffelt, damit sie nicht alle gleichzeitig dran sind
      const stagger = id === MAIN_ACCOUNT ? 0 : (id % 10) * 20_000;
      const nextLi = st.error && lastRun
        ? Math.max(Date.now() + 45_000, new Date(lastRun).getTime() + LI_RETRY_MS) + Math.random() * 45_000
        : recent
          ? Date.now() + LI_MIN_MS + Math.random() * (LI_MAX_MS - LI_MIN_MS)
          : Date.now() + 45_000 + Math.random() * 45_000 + stagger;
      withAccount(id, () => store.setSyncStatus("linkedin", { nextRun: new Date(nextLi).toISOString() }));
      t = { nextLi, nextEnrich: Date.now() + 20 * 60_000 + stagger };
      timing.set(id, t);
    }
    return t;
  };
  const tick = async () => {
    try {
      const now = Date.now();
      if (now >= nextEmail) {
        nextEmail = now + EMAIL_EVERY_MS;
        if (inboxSettings().email && loadAccounts().length) {
          await runEmailSync().catch((e) => console.error("[Inbox/E-Mail]", (e as Error).message));
        }
      }
      const accounts = (db.prepare("SELECT id FROM accounts WHERE active = 1 ORDER BY id").all() as { id: number }[]).map((a) => a.id);
      for (const id of accounts) {
        const t = timingOf(id);
        await withAccount(id, async () => {
          // Profildaten der Gesprächspartner nachholen: ein Profil alle 5–10 Minuten, nie während eines Abrufs
          if (now >= t.nextEnrich && !liRunning && !linkedInBlocker()) {
            t.nextEnrich = now + nextEnrichDelayMs();
            await enrichOne().catch((e) => console.error(`[Inbox/Profil] Konto ${id}:`, (e as Error).message));
          }
          // ein manueller Abruf verschiebt den nächsten geplanten
          const planned = store.syncStatus().linkedin.nextRun;
          if (planned) t.nextLi = Math.max(t.nextLi, new Date(planned).getTime());
          if (now >= t.nextLi) {
            if (liRunning) {
              // ein anderer Abruf läuft (z. B. von Hand gestartet): in einer Minute erneut schauen, ohne Fehlermeldung
              t.nextLi = now + 60_000;
            } else if (linkedInBlocker()) {
              // später erneut prüfen, ohne Zähler zu verändern
              t.nextLi = now + 10 * 60_000;
            } else {
              await runLinkedInSync().catch((e) => console.error(`[Inbox/LinkedIn] Konto ${id}:`, (e as Error).message));
              t.nextLi = new Date(store.syncStatus().linkedin.nextRun ?? now + LI_MIN_MS).getTime();
            }
          }
        });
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
