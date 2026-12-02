/**
 * Ausfälle (Schritt 51, Chaos-Tests): Internet weg, Festplatte voll, Datenbank gesperrt.
 * Der Planer hält dann sicher an, meldet es in Klartext und macht von selbst weiter, sobald es wieder geht.
 * Dieser Teil kennt nur den Zustand und die Texte; entschieden wird in engine.ts.
 */

/** Fehler, die vor dem Senden auftreten, weil das Netz fehlt (Verbindung kam gar nicht zustande). */
const NETWORK_CORE =
  /ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|\bEDNS\b|getaddrinfo|network is unreachable|fetch failed|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NETWORK_CHANGED|ERR_CONNECTION_(RESET|TIMED_OUT|CLOSED)|ERR_ADDRESS_UNREACHABLE|ERR_PROXY/i;
/** „Verbindung verweigert“ heißt: der Server ist erreichbar, will aber nicht (falscher Anschluss oder Name). Das ist kein Internetausfall. */
const REFUSED = /ECONNREFUSED|ERR_CONNECTION_REFUSED/i;
/** nodemailer sagt bei jedem Verbindungsfehler ECONNECTION; das allein ist nur dann ein Netzausfall, wenn nicht „verweigert“ dabeisteht. */
const GENERIC = /ECONNECTION/i;
export function isNetworkError(text: string | undefined | null): boolean {
  if (!text) return false;
  if (NETWORK_CORE.test(text)) return true; // ein klares Netzzeichen genügt, auch wenn bei einer anderen Adresse „verweigert“ stand
  return GENERIC.test(text) && !REFUSED.test(text);
}

// ---- Kein Internet: wiederholt freundlich anklopfen statt Schritte zu verbrauchen ----
const BACKOFF_MIN = [1, 2, 5, 10];
let offline: { until: number; n: number } | null = null;
let failedOnce = false;

/** Merkt sich den Ausfall. Gibt die Wartezeit in Minuten zurück (1, 2, 5, dann höchstens 10). Der erste Aufruf je Ausfall gibt `first` zurück. */
export function noteOffline(now = Date.now()): { minutes: number; first: boolean } {
  const n = (offline?.n ?? 0) + 1;
  const minutes = BACKOFF_MIN[Math.min(n, BACKOFF_MIN.length) - 1];
  const first = !failedOnce;
  failedOnce = true;
  offline = { until: now + minutes * 60_000, n };
  return { minutes, first };
}
export function noteOnline(): void {
  offline = null;
  failedOnce = false;
}
/** Bis wann wartet der Planer wegen fehlendem Internet? null: kein Ausfall. */
export function offlineHold(now = Date.now()): { until: number; text: string } | null {
  if (!offline || offline.until <= now) return null;
  return { until: offline.until, text: "Keine Internetverbindung. Der Bot probiert es in ein paar Minuten von selbst wieder." };
}

// ---- Speicher: Datenbank gesperrt oder Festplatte voll ----
export type StorageKind = "full" | "locked" | "io";
export function storageKind(err: unknown): StorageKind | null {
  const e = err as { code?: string; errstr?: string; message?: string; errcode?: number } | undefined;
  const text = `${e?.code ?? ""} ${e?.errstr ?? ""} ${e?.message ?? ""}`;
  const base = typeof e?.errcode === "number" ? e.errcode & 0xff : -1; // erweiterte Fehlernummern haben die Grundnummer unten
  if (/SQLITE_FULL|ENOSPC|disk is full|no space left/i.test(text) || base === 13) return "full";
  if (/SQLITE_BUSY|SQLITE_LOCKED|database is locked|table is locked|EBUSY/i.test(text) || base === 5 || base === 6) return "locked";
  if (/SQLITE_IOERR|SQLITE_READONLY|SQLITE_CANTOPEN|disk I\/O error|readonly database|read-only|EROFS|\bEIO\b|unable to open database/i.test(text) || base === 10 || base === 8 || base === 14) return "io";
  return null;
}
const TEXT: Record<StorageKind, string> = {
  io: "Die Datenbank-Datei lässt sich gerade nicht beschreiben (Laufwerksfehler, schreibgeschützt oder ein USB-Laufwerk wurde abgezogen). Der Bot hat angehalten, damit nichts doppelt gesendet wird, und macht von selbst weiter, sobald es wieder geht.",
  full: "Die Festplatte ist voll, deshalb kann der Bot nichts mehr speichern. Er hat angehalten, damit nichts doppelt gesendet wird. Schaffe etwas Platz (zum Beispiel den Papierkorb leeren), dann macht er von selbst weiter.",
  locked: "Die Datenbank ist gerade gesperrt, vermutlich greift ein anderes Programm darauf zu (zum Beispiel eine Sicherung oder ein zweites Fenster des Bots). Der Bot hat angehalten, damit nichts doppelt gesendet wird, und macht von selbst weiter, sobald sie frei ist.",
};
let storage: { kind: StorageKind; since: number } | null = null;
export function noteStorage(kind: StorageKind): void {
  if (storage?.kind !== kind) storage = { kind, since: Date.now() };
}
export function clearStorage(): void {
  storage = null;
}
/** Klartext, wenn der Speicher gerade streikt, sonst null. */
export const storageProblem = (): string | null => (storage ? TEXT[storage.kind] : null);

/** Nur für Tests. */
export function __reset(): void {
  offline = null;
  failedOnce = false;
  storage = null;
}
/** Nur für Tests: die Wartezeit wegen fehlendem Internet ist abgelaufen. */
export function __expireHold(): void {
  if (offline) offline.until = 0;
}
