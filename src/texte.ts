/**
 * Klartext für Fehler: die eine Stelle, an der technische Rohmeldungen in einfaches Deutsch übersetzt werden.
 *
 * Regeln für jede Meldung, die Sascha sieht (PC, Handy, Push):
 *  1. Sagen, was los ist, in kurzen Sätzen. Keine Fachwörter (kein HTTP, SMTP, IMAP, API, URL, Token, ID, .env, JSON).
 *  2. Wenn es etwas zu tun gibt: den nächsten Schritt nennen („Bitte … “), mit dem Ort in der App.
 *  3. Keine Schuldzuweisung („Du hast …“), keine Codes, keine Dateipfade.
 *
 * `klartext(e)` ist das Netz unter den fest geschriebenen Texten: Fehler von außen (Netzwerk, Datenbank,
 * Mail-Server, LinkedIn) kommen sonst als Rohtext beim Nutzer an. Die Tests (src/texte.test.ts) prüfen
 * außerdem alle fest geschriebenen Meldungen im Quelltext auf Fachwörter.
 */

/** Wörter, die in einer Meldung für Nutzer nichts verloren haben. */
export const VERBOTENE_WOERTER =
  /\b(HTTPS?(?!:\/\/)|SMTP|IMAP|API|URL|JSON|SQL|SQLITE|ID|Token|Webhook-URL|REMOTE_PORT|DATA_DIR|MAIL_USER|MAIL_PASSWORD|AI_MODEL|undefined|null|NaN|stack|Exception|ECONN\w*|ENOTFOUND|ETIMEDOUT|EACCES|ENOENT)\b|\.env\b/i;

const NETZ = ["ENOTFOUND", "ETIMEDOUT", "ECONNREFUSED", "ECONNRESET", "EAI_AGAIN", "EPIPE", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"];

export const NETZ_FEHLER = "Die Verbindung hat nicht geklappt. Bitte prüfe das Internet und versuche es gleich noch einmal.";
export const ALLGEMEIN = "Das hat nicht geklappt. Bitte versuche es noch einmal. Hilft das nicht, öffne in der App „Hilfe“ und dort „Probleme“.";

/** Übersetzt eine beliebige Fehlermeldung in Klartext. Schon freundliche Meldungen bleiben unverändert. */
export function klartext(e: unknown): string {
  const err = (e ?? {}) as { message?: unknown; code?: unknown; status?: unknown; responseText?: unknown; authenticationFailed?: unknown };
  const msg = typeof err.message === "string" ? err.message.trim() : typeof e === "string" ? e.trim() : "";
  const code = typeof err.code === "string" ? err.code : "";
  const status = typeof err.status === "number" ? err.status : 0;

  // Eigene, schon freundliche Meldungen der App („Bitte …“) bleiben unverändert, auch wenn Namen darin vorkommen
  if (msg && !code && !status && /\bBitte\b/.test(msg) && !/^(Error|TypeError|SyntaxError)\b/.test(msg)) return msg;
  if (err.authenticationFailed || /AUTHENTICATIONFAILED|Invalid credentials|LOGIN failed|\b535\b/i.test(`${err.responseText ?? ""} ${msg}`)) {
    return "Die Anmeldung am Postfach hat nicht geklappt. Bitte prüfe Adresse und Passwort unter Einstellungen → E-Mail-Postfächer.";
  }
  if (NETZ.includes(code) || /fetch failed|network|socket hang up|getaddrinfo|timed? ?out/i.test(msg)) return NETZ_FEHLER;
  if (/^SQLITE_BUSY|database is locked/i.test(code + msg)) return "Die Daten werden gerade von etwas anderem bearbeitet. Bitte warte einen Moment und versuche es noch einmal.";
  if (/UNIQUE constraint failed/i.test(msg)) return "Das gibt es schon. Bitte wähle einen anderen Namen oder Eintrag.";
  if (/constraint failed/i.test(msg)) return "Diese Eingabe passt nicht zu den vorhandenen Daten. Bitte prüfe sie und lade die Seite neu.";
  if (/^SQLITE_FULL|ENOSPC|no space left|database or disk is full/i.test(code + msg)) return "Auf dem Rechner ist kein Speicherplatz mehr frei. Bitte räume etwas Platz frei und versuche es noch einmal.";
  if (/^SQLITE|^ERR_SQLITE|readonly database|database disk image/i.test(code + msg)) return "Die Daten lassen sich gerade nicht lesen. Bitte starte den Outreach-Bot neu. Hilft das nicht, stelle unter Einstellungen → Datensicherung eine Sicherung wieder her.";
  if (/^(EACCES|EPERM|EROFS)$/.test(code)) return "Auf diesen Ordner darf der Outreach-Bot nicht zugreifen. Bitte wähle einen anderen Ordner.";
  if (code === "ENOENT") return "Diese Datei oder dieser Ordner wurde nicht gefunden. Bitte wähle sie noch einmal aus.";
  if (/^SyntaxError|Unexpected token|in JSON at position|is not valid JSON/i.test(msg)) return "Die Antwort oder die Datei war nicht lesbar. Bitte versuche es noch einmal.";
  if (status === 401 || status === 403) return "Der Zugang wurde abgelehnt. Bitte prüfe den Schlüssel unter Einstellungen → Zugänge.";
  if (status === 429) return "Es wurden zu viele Anfragen gestellt. Bitte warte ein paar Minuten und versuche es noch einmal.";
  if (status >= 500) return "Der andere Dienst hat gerade selbst ein Problem. Bitte versuche es später noch einmal.";
  if (!msg || msg === "Unbekannter Fehler") return ALLGEMEIN;
  // Rohe Meldungen mit Fachwörtern, Codes oder Dateipfaden nicht durchreichen
  if (VERBOTENE_WOERTER.test(msg) || /\bat \S+:\d+|[A-Z]:\\|\/home\/|node_modules/.test(msg)) return ALLGEMEIN;
  return msg;
}

/** Fehlertext einer Antwort der Server-Seite, die man im Browser zeigt. Gleiche Regeln wie `klartext`. */
export function antwortFehler(status: number): string {
  if (status === 413) return "Die Datei ist zu groß. Bitte wähle eine kleinere Datei.";
  if (status === 401) return "Bitte melde dich an.";
  if (status === 404) return "Das gibt es nicht mehr. Bitte lade die Seite neu.";
  if (status === 429) return "Es wurden zu viele Anfragen gestellt. Bitte warte ein paar Minuten.";
  if (status >= 500) return "Im Outreach-Bot ist etwas schiefgelaufen. Bitte versuche es noch einmal.";
  return "Die Anfrage war nicht lesbar. Bitte lade die Seite neu und versuche es noch einmal.";
}
