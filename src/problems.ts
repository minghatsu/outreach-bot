/**
 * Probleme in Klartext und Diagnose-Paket (Einstellungen → Probleme).
 *
 * - Fehler, die der Bot sonst nur in sein Konsolenprotokoll schreibt, werden hier in einen verständlichen Satz
 *   mit Zeitpunkt und einem Hinweis übersetzt. Dazu kommen fehlgeschlagene Aktionen aus der Aktionsliste.
 * - „Diagnose speichern“ liefert eine Textdatei: Version, Zustand, Zahlen und die letzten Probleme.
 *   Sie enthält bewusst KEINE Namen, Adressen, Passwörter, Schlüssel oder Nachrichtentexte (siehe redact/scrubSecrets).
 * - Nichts wird automatisch gesendet. Die Datei lädt nur der Browser herunter, wenn man den Knopf drückt.
 */
import express from "express";
import os from "node:os";
import { db, getAccountSetting } from "./db.ts";
import { currentAccountId } from "./scope.ts";
import { APP_VERSION } from "./version.ts";
import { KEY_NAMES, keyStatus } from "./keys.ts";
import { loadAccounts, storedAccounts } from "./email/accounts.ts";
import { backupStatus } from "./backup/backup.ts";

db.exec(`
CREATE TABLE IF NOT EXISTS problem_log (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL DEFAULT 1,
  first_at TEXT NOT NULL DEFAULT (datetime('now')),
  at TEXT NOT NULL DEFAULT (datetime('now')),
  area TEXT NOT NULL,
  text TEXT NOT NULL,
  hint TEXT NOT NULL DEFAULT '',
  tech TEXT NOT NULL DEFAULT '',
  n INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_problem_at ON problem_log(account_id, at);
`);

/* ---------- Schwärzen ---------- */

/** Macht einen Text unbedenklich: keine Adressen, Zugangsdaten, Zitate (könnten Nachrichtentext sein), Zahlenfolgen. */
export function redact(raw: string, max = 200): string {
  return String(raw ?? "")
    .replace(/\s+/g, " ")
    .replace(/https?:\/\/([^\s/"'<>]+)[^\s"'<>]*/gi, "$1") // nur der Servername bleibt
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[Adresse]")
    .replace(/\b(?:[a-z0-9-]+\.)+[a-z]{2,}\/[^\s"'<>]*/gi, (m) => m.split("/")[0]) // Adresse ohne https:// (z. B. linkedin.com/in/name): Profilname weg
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, "[IP]") // IP-Adressen
    .replace(/\b(?:sk|pk|key|tok|xox[a-z])[-_][\w-]{8,}/gi, "[Schlüssel]")
    .replace(/\b(?:Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, "[Schlüssel]")
    .replace(/\b(?:li_at|JSESSIONID|password|passwort|pass|pwd|token|secret|api[_-]?key|cookie)\s*[=:]\s*\S+/gi, "[Zugangsdaten]")
    .replace(/\b[A-Za-z0-9_-]{24,}\b/g, "[Kennung]")
    .replace(/"[^"]{4,}"|„[^“]{4,}“|'[^']{4,}'/g, "„…“") // Zitate: könnten Nachrichtentext oder Namen enthalten
    .replace(/\+?\d[\d ()/-]{7,}\d/g, "[Nummer]")
    .replace(/\b[A-Za-z]:\\[^"'<>|?*:\n]*/g, "[Pfad]") // Windows-Pfade samt Benutzername, auch mit Leerzeichen
    .replace(/(?<![\w.:])\/(?:[\w. -]+\/)+[\w. -]*/g, "[Pfad]") // Unix-Pfade (/home/…, /Users/…)
    .slice(0, max)
    .trim();
}

/** Alle echten Geheimnisse dieser Installation, damit sie auch dann nie in der Datei landen, wenn die Muster oben sie verpassen. */
function knownSecrets(): string[] {
  const out = new Set<string>();
  const add = (v: unknown) => { if (typeof v === "string" && v.length >= 8) out.add(v); };
  try { for (const a of loadAccounts()) add(a.pass); } catch { /* keine Postfächer */ }
  try { for (const a of storedAccounts()) add(a.pass); } catch { /* ebenso */ }
  for (const n of KEY_NAMES) add(process.env[n]);
  for (const [k, v] of Object.entries(process.env)) if (/(?:PASSWORD|_PASS|TOKEN|SECRET|API_KEY)$/i.test(k)) add(v);
  // Gespeicherte Einstellungen: nur Felder, die ausdrücklich Geheimnisse sind
  const SECRET_KEY = /^(?:pass|password|passwd|pwd|token|secret|privatekey|private_key|cookie|apikey|api_key|[A-Z]+_API_KEY)$/i;
  const SECRET_SETTING = /^(?:apiKeys|remotePassword|vapid|extToken|emailUnsubscribeSecret)$/;
  const walk = (v: unknown, secret: boolean, depth: number) => {
    if (depth > 4 || v == null) return;
    if (typeof v === "string") { if (secret) add(v); return; }
    if (Array.isArray(v)) { for (const x of v) walk(x, secret, depth + 1); return; }
    if (typeof v === "object") for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, secret || SECRET_KEY.test(k), depth + 1);
  };
  try {
    for (const r of db.prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[]) {
      let parsed: unknown; try { parsed = JSON.parse(r.value); } catch { continue; }
      walk(parsed, SECRET_SETTING.test(r.key.replace(/:\d+$/, "")), 0);
    }
  } catch { /* keine Einstellungen */ }
  return [...out].sort((a, b) => b.length - a.length);
}

/** Namen aller Kontakte und Gesprächspartner (einzelne Wörter), damit sie nie in Freitexten der Diagnose stehen. */
let nameCache: { at: number; set: Set<string> } | null = null;
function nameTokens(): Set<string> {
  if (nameCache && Date.now() - nameCache.at < 60_000) return nameCache.set;
  const set = new Set<string>();
  const add = (v: unknown) => { for (const w of String(v ?? "").split(/[\s,.;:()/-]+/)) if (w.length >= 3) set.add(w.toLowerCase()); };
  try { for (const r of db.prepare("SELECT first_name, last_name, company FROM contacts").all() as Record<string, string>[]) { add(r.first_name); add(r.last_name); add(r.company); } } catch { /* leer */ }
  try { for (const r of db.prepare("SELECT DISTINCT counterpart_name FROM inbox_conversations").all() as { counterpart_name: string }[]) add(r.counterpart_name); } catch { /* leer */ }
  nameCache = { at: Date.now(), set };
  return set;
}
/** Für Tests: Namenliste neu einlesen. */
export const resetNameCache = (): void => { nameCache = null; };
const hasName = (text: string, names: Set<string>) => text.split(/[^\p{L}\p{N}]+/u).some((w) => w.length >= 3 && names.has(w.toLowerCase()));
function scrubNames(text: string, names: Set<string>): string {
  return text.replace(/[\p{L}\p{N}]{3,}/gu, (w) => (names.has(w.toLowerCase()) ? "[Name]" : w));
}

export function scrubSecrets(text: string): string {
  let t = text;
  for (const s of knownSecrets()) t = t.split(s).join("[entfernt]");
  return t;
}

/* ---------- Übersetzen in Klartext ---------- */

export interface Explained { area: string; text: string; hint: string }

const AREAS: [RegExp, string][] = [
  [/^(Inbox\/E-Mail|IMAP|Mail-Echtzeit)/i, "E-Mail-Abruf"],
  [/^(Inbox\/LinkedIn|Inbox\/Profil|Inbox)/i, "LinkedIn-Nachrichten"],
  [/^Planer/i, "Versand"],
  [/^Sicherung/i, "Datensicherung"],
  [/^W[aä]chter/i, "LinkedIn-Selbsttest"],
  [/^(Push|Wochenbericht)/i, "Benachrichtigungen und Berichte"],
  [/^(Integrationen)/i, "Anbindungen"],
  [/^Geplant/i, "Geplante Nachrichten"],
  [/^(Kontaktpflege|Aufbewahrung|Dubletten)/i, "Kontaktpflege"],
  [/^(Termin|Erinnerung)/i, "Kalender"],
  [/^Erweiterung/i, "Browser-Erweiterung"],
];

const CAUSES: { re: RegExp; text: string; hint: string }[] = [
  // Zuerst die Fälle, bei denen die Ursache im Text des Bots selbst steht, damit breite Muster sie nicht überstimmen
  { re: /PAUSIERT/i,
    text: "Der Versand wurde zum Schutz angehalten und wartet auf dich.", hint: "Lies in der Übersicht den Grund und starte den Planer erst danach wieder. Von selbst geht er nicht weiter." },
  { re: /Unterbrechung während des Sendens/i,
    text: "Der Bot wurde beim Senden unterbrochen und hat den Eintrag sicherheitshalber angehalten.", hint: "Schau in der Kampagne nach, ob die Nachricht angekommen ist, und gib sie dann frei oder verwirf sie." },
  { re: /Wiederherstellung fehlgeschlagen/i,
    text: "Das Zurückspielen der Sicherung hat nicht geklappt.", hint: "Der bisherige Stand wurde nicht verändert. Wähle in den Einstellungen eine andere Sicherung." },
  { re: /ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|getaddrinfo|network is unreachable|fetch failed|ERR_INTERNET|ERR_NAME_NOT_RESOLVED/i,
    text: "Keine Internetverbindung.", hint: "Prüfe das WLAN am Laptop. Der Bot versucht es von selbst wieder, du musst nichts tun." },
  // Programmfehler vor allem, was nach LinkedIn oder Postfach klingt: Wörter wie „signIn“ stecken auch in Fehlern des Programms
  { re: /\b(?:TypeError|ReferenceError|RangeError|SyntaxError)\b|Unexpected token|is not a function|Cannot read propert/i,
    text: "Im Programm ist ein unerwarteter Fehler aufgetreten.", hint: "Speichere unten die Diagnose und gib sie weiter. Der Bot läuft normalerweise trotzdem weiter." },
  { re: /waiting for (?:locator|selector)|locator\(|strict mode violation|Kein Vernetzen-Knopf|nicht mehr in der Liste/i,
    text: "Eine Stelle auf LinkedIn sah nicht so aus wie erwartet.", hint: "Prüfe unter Einstellungen → LinkedIn-Selbsttest, ob LinkedIn etwas umgebaut hat. Dann ist die betroffene Aktion zum Schutz angehalten." },
  { re: /ETIMEDOUT|timed? ?out|timeout|ECONNRESET|ECONNREFUSED|socket hang up|EPIPE|ECONNABORTED/i,
    text: "Die Gegenseite hat nicht rechtzeitig geantwortet.", hint: "Meist ist das kurz. Der Bot versucht es später noch einmal. Bleibt es über Stunden, prüfe deine Internetverbindung." },
  { re: /AUTHENTICATIONFAILED|invalid credentials|LOGIN failed|\b535\b|username and password not accepted|authentication failed|auth(?:orization)? failed/i,
    text: "Die Anmeldung beim Postfach wurde abgelehnt.", hint: "Öffne Einstellungen → Verbindungen und trage das Passwort des Postfachs neu ein. Bei manchen Anbietern braucht es ein eigenes App-Passwort." },
  { re: /invalid x-api-key|invalid api[_ -]?key|authentication_error|permission_error|\b401\b/i,
    text: "Der eingetragene Zugangsschlüssel wird nicht akzeptiert.", hint: "Öffne Einstellungen → Zugänge und trage den Schlüssel neu ein." },
  { re: /\b429\b|rate.?limit|too many requests|overloaded|\b529\b/i,
    text: "Der Dienst bremst gerade, weil zu viele Anfragen kamen.", hint: "Das legt sich von selbst. Der Bot wartet und versucht es später wieder." },
  { re: /ENOSPC|no space left|disk full|database or disk is full/i,
    text: "Auf dem Laptop ist kein Speicherplatz mehr frei.", hint: "Schaffe Platz auf der Festplatte (Papierkorb leeren, alte Downloads löschen). Danach läuft der Bot weiter." },
  { re: /EBUSY|EPERM|EACCES|SQLITE_BUSY|database is locked|resource busy|permission denied/i,
    text: "Eine Datei war gerade gesperrt, zum Beispiel durch ein Virenprogramm oder die Cloud-Sicherung.", hint: "Meist verschwindet das von selbst. Tritt es immer wieder auf, schließe andere Programme, die den Outreach-Ordner nutzen." },
  { re: /Target (?:page, context or browser )?closed|browser has been closed|browser.*(?:disconnected|crash)|Page crashed|Protocol error/i,
    text: "Das Browserfenster für LinkedIn wurde geschlossen oder ist abgestürzt.", hint: "Lass das Fenster beim nächsten Lauf offen. Der Bot öffnet es bei Bedarf selbst neu." },
  { re: /checkpoint|authwall|captcha|security verification|login required|sign.?in required|session (?:expired|invalid)|nicht angemeldet/i,
    text: "LinkedIn verlangt eine neue Anmeldung oder eine Bestätigung.", hint: "Öffne LinkedIn im Bot-Fenster, melde dich an oder bestätige die Frage. Danach in der Übersicht den Planer wieder starten." },
  { re: /Versand fehlgeschlagen|\bSMTP\b|\b55\d\b|mailbox unavailable|recipient rejected/i,
    text: "Eine E-Mail konnte nicht zugestellt werden.", hint: "Prüfe die Adresse des Empfängers und das Postfach unter Einstellungen → Verbindungen." },
];

/** Technisch klingender Text? Dann nie wörtlich anzeigen. */
const TECHNICAL = /Error|Exception|\bat \S+:\d+|ERR_|\bE[A-Z]{4,}\b|[{}[\]]|\/|\\|=>|0x[0-9a-f]+|\bnull\b|\bundefined\b/;

export function explain(raw: string, tag = "", names: Set<string> = nameTokens()): Explained {
  const text = String(raw ?? "");
  const t = tag || (text.match(/^\s*\[([^\]]+)\]/)?.[1] ?? "");
  const area = AREAS.find(([re]) => re.test(t))?.[1] ?? "Programm";
  const hit = CAUSES.find((c) => c.re.test(text));
  if (hit) return { area, text: hit.text, hint: hit.hint };
  // Eigene deutsche Sätze des Bots ohne Technik dürfen so stehen bleiben
  const rawLine = text.replace(/^\s*\[[^\]]+\]\s*/, "").split("\n")[0];
  const own = redact(rawLine, 160);
  if (own && !TECHNICAL.test(rawLine) && !TECHNICAL.test(own) && /\s/.test(own) && /[a-zäöü]/.test(own) && !/\[(?:Adresse|Schlüssel|Zugangsdaten|Kennung|Nummer|Pfad)\]|„…“/.test(own) && !hasName(own, names))
    return { area, text: /[.!?]$/.test(own) ? own : own + ".", hint: "Der Bot versucht es später von selbst wieder. Hilft das nicht, speichere unten die Diagnose." };
  return { area, text: "Etwas hat nicht geklappt.", hint: "Der Bot versucht es später von selbst wieder. Hilft das nicht, speichere unten die Diagnose." };
}

/* ---------- Aufzeichnen ---------- */

const DEDUPE_MIN = 30;

export function recordProblem(raw: string, tag = "", accountId?: number, prefix = ""): void {
  try {
    if (/^\s*\(node:\d+\)|ExperimentalWarning|DeprecationWarning/.test(raw)) return; // Hinweise von Node selbst sind kein Problem für Sascha
    // Fehler, die außerhalb eines Kontos geloggt werden („[Inbox/LinkedIn] Konto 2: …“), gehören trotzdem zu diesem Konto
    const named = Number(raw.match(/\bKonto (\d+)\b/)?.[1]);
    const acc = accountId ?? (named && db.prepare("SELECT 1 FROM accounts WHERE id = ?").get(named) ? named : currentAccountId());
    const names = nameTokens();
    const e = explain(raw, tag, names);
    const text = prefix ? `${prefix} ${e.text}` : e.text;
    const tech = scrubNames(redact(raw.replace(/^\s*\[[^\]]+\]\s*/, ""), 300), names);
    const same = db.prepare(
      `SELECT id FROM problem_log WHERE account_id = ? AND area = ? AND text = ? AND at > datetime('now', ?) ORDER BY id DESC LIMIT 1`,
    ).get(acc, e.area, text, `-${DEDUPE_MIN} minutes`) as { id: number } | undefined;
    if (same) db.prepare("UPDATE problem_log SET n = n + 1, at = datetime('now'), tech = ? WHERE id = ?").run(tech, same.id);
    else {
      db.prepare("INSERT INTO problem_log (account_id, area, text, hint, tech) VALUES (?, ?, ?, ?, ?)").run(acc, e.area, text, e.hint, tech);
      db.prepare("DELETE FROM problem_log WHERE account_id = ? AND (id NOT IN (SELECT id FROM problem_log WHERE account_id = ? ORDER BY id DESC LIMIT 500) OR at < datetime('now', '-60 days'))").run(acc, acc);
    }
  } catch { /* Das Problemprotokoll darf nie selbst zum Problem werden */ }
}

const ACTION_LABEL: Record<string, string> = {
  visit: "Profilbesuch", invite: "Einladung", follow: "Folgen", like: "Liken", endorse: "Fähigkeit bestätigen", message: "LinkedIn-Nachricht",
  react: "Reaktion auf eine Nachricht", withdraw: "Einladung zurückziehen", email: "E-Mail", find_email: "E-Mail-Suche",
};

/** Eine Aktion ist wirklich gescheitert (nicht nur übersprungen oder verschoben). */
export function recordActionFailure(type: string, detail: string | null | undefined): void {
  recordProblem(detail ?? "", "Planer", undefined, `${ACTION_LABEL[type] ?? "Aktion"} nicht ausgeführt.`);
}

let installed = false;
/** Hängt sich an console.error (und die wichtigsten Warnungen), damit alle bisherigen Fehlermeldungen im Protokoll landen. */
export function captureProblems(): void {
  if (installed) return;
  installed = true;
  const fmt = (args: unknown[]) => args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : typeof a === "string" ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })())).join(" ");
  const origErr = console.error.bind(console);
  console.error = (...args: unknown[]) => { origErr(...args); recordProblem(fmt(args)); };
  const origWarn = console.warn.bind(console);
  console.warn = (...args: unknown[]) => {
    origWarn(...args);
    const s = fmt(args);
    if (/PAUSIERT|Unterbrechung während des Sendens/.test(s)) recordProblem(s);
  };
  // Nur beobachten, nicht abfangen: ein Absturz bleibt ein Absturz (der Wächter startet neu), steht aber danach im Protokoll
  process.on("uncaughtExceptionMonitor", (e) => recordProblem(`${e.name}: ${e.message}`));
}

/* ---------- Lesen ---------- */

export interface ProblemItem { id: string; at: string; area: string; text: string; hint: string; n: number; tech: string }

export function listProblems(limit = 100, accountId = currentAccountId()): ProblemItem[] {
  return (db.prepare("SELECT * FROM problem_log WHERE account_id = ? ORDER BY at DESC, id DESC LIMIT ?").all(accountId, limit) as
    { id: number; at: string; area: string; text: string; hint: string; n: number; tech: string }[])
    .map((r) => ({ id: `p${r.id}`, at: r.at, area: r.area, text: r.text, hint: r.hint, n: r.n, tech: r.tech }));
}

export function clearProblems(accountId = currentAccountId()): void {
  db.prepare("DELETE FROM problem_log WHERE account_id = ?").run(accountId);
}

/* ---------- Diagnose-Paket ---------- */

const yesNo = (b: boolean) => (b ? "ja" : "nein");

export function buildDiagnosis(now = new Date(), accountId = currentAccountId()): string {
  const L: string[] = [];
  const count = (sql: string, ...a: unknown[]) => { try { return (db.prepare(sql).get(...(a as never[])) as { n: number }).n; } catch { return 0; } };
  L.push("Outreach-Bot Diagnose");
  L.push(`Erstellt: ${now.toISOString()}`);
  L.push("Diese Datei enthält keine Namen, Adressen, Passwörter, Schlüssel oder Nachrichtentexte. Sie wurde nicht gesendet.");
  L.push("");
  L.push("== Programm ==");
  L.push(`Version: ${APP_VERSION}`);
  L.push(`System: ${os.platform()} ${os.release()}, ${os.arch()}`);
  L.push(`Node: ${process.version}`);
  L.push(`Läuft seit: ${Math.round(process.uptime() / 60)} Minuten`);
  L.push(`Arbeitsspeicher des Bots: ${Math.round(process.memoryUsage().rss / 1048576)} MB, frei am Laptop: ${Math.round(os.freemem() / 1048576)} MB`);
  L.push("");
  L.push("== Zustand ==");
  const p = getAccountSetting<{ paused: boolean; reason?: string }>("pause", { paused: false });
  L.push(`Planer pausiert: ${yesNo(p.paused)}${p.paused && p.reason ? ` (Grund: ${scrubNames(redact(p.reason, 160), nameTokens())})` : ""}`);
  let nAcc = 0; try { nAcc = loadAccounts().length; } catch { /* keine */ }
  L.push(`E-Mail-Postfächer eingerichtet: ${nAcc}`);
  const ks = keyStatus();
  for (const n of KEY_NAMES) L.push(`${n} eingetragen: ${yesNo(ks[n].set)}`);
  try {
    const b = backupStatus();
    L.push(`Letzte Datensicherung: ${b.lastOk ?? "noch keine"}${b.lastError ? ` (Fehler: ${scrubNames(redact(b.lastError, 160), nameTokens())})` : ""}`);
    L.push(`Vorhandene Sicherungen: ${b.backups.length}, zweiter Ordner erreichbar: ${b.extraReachable === null ? "nicht eingerichtet" : yesNo(b.extraReachable)}`);
  } catch { L.push("Datensicherung: Stand nicht lesbar"); }
  const wd = getAccountSetting<{ at?: string; checks?: { label: string; status: string }[] }>("watchdog", {});
  L.push(`LinkedIn-Selbsttest: ${wd.at ? `zuletzt ${wd.at}` : "noch nie gelaufen"}`);
  for (const c of wd.checks ?? []) L.push(`  - ${redact(c.label, 80)}: ${c.status}`);
  L.push("");
  L.push("== Zahlen (nur Anzahlen) ==");
  L.push(`Kontakte: ${count("SELECT COUNT(*) AS n FROM contacts WHERE account_id = ?", accountId)}`);
  L.push(`Kampagnen: ${count("SELECT COUNT(*) AS n FROM campaigns WHERE account_id = ?", accountId)}`);
  L.push(`Aktionen in den letzten 7 Tagen: ${count("SELECT COUNT(*) AS n FROM actions WHERE account_id = ? AND at > datetime('now','-7 days')", accountId)}`);
  L.push("");
  L.push("== Probleme (neueste zuerst) ==");
  const items = listProblems(100, accountId);
  const names = nameTokens();
  if (!items.length) L.push("Keine.");
  for (const it of items) {
    L.push(`${it.at} UTC · ${it.area}${it.n > 1 ? ` · ${it.n} Mal` : ""}`);
    L.push(`  ${scrubNames(it.text, names)}`);
    if (it.tech) L.push(`  Technik: ${scrubNames(it.tech, names)}`);
  }
  // Letzte Absicherung: bekannte Geheimnisse und übrig gebliebene Adressen entfernen
  return scrubSecrets(L.join("\n")).replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[Adresse]") + "\n";
}

/* ---------- Oberfläche ---------- */

export const problemsRouter = express.Router();

problemsRouter.get("/api/problems", (_req, res) => {
  const items = listProblems(100);
  const recent = items.filter((i) => Date.parse(i.at.replace(" ", "T") + "Z") > Date.now() - 24 * 3600_000).length;
  res.json({ items, recent });
});
problemsRouter.post("/api/problems/clear", (_req, res) => { clearProblems(); res.json({ ok: true }); });
problemsRouter.get("/api/problems/diagnosis", (_req, res) => {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="Outreach-Bot-Diagnose-${stamp}.txt"`);
  res.setHeader("Cache-Control", "no-store");
  res.send(buildDiagnosis());
});
