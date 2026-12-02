/**
 * Versionsnummer und „Was ist neu“ nach einem Update.
 * Im Windows-Programm liegt die echte Version (z. B. 0.4.57) in ../version.txt neben dem App-Ordner,
 * sonst gilt die aus package.json.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { db, getSetting, setSetting } from "./db.ts";

function readVersion(): string {
  for (const f of [path.resolve("..", "version.txt"), path.resolve("version.txt")]) {
    try {
      const v = readFileSync(f, "utf8").trim();
      if (/^\d+\.\d+\.\d+/.test(v)) return v;
    } catch { /* nicht vorhanden */ }
  }
  try {
    return (JSON.parse(readFileSync(path.resolve("package.json"), "utf8")) as { version: string }).version;
  } catch {
    return "0.0.0";
  }
}

export const APP_VERSION = readVersion();

/**
 * Neuerungen, neueste zuerst. `version` ist die erste Version, die den Punkt enthält.
 * Automatische Releases zählen nur die letzte Stelle hoch (0.4.57), daher reicht hier z. B. 0.4.1.
 */
export const CHANGES: { version: string; items: string[] }[] = [
  {
    version: "0.4.307",
    items: [
      "Arbeitszeiten über Mitternacht (z. B. 20–3 Uhr) sind möglich; das Tageslimit gilt für die ganze Nacht",
      "Bereits gespeicherte Zeiten wie 18–9 Uhr gelten jetzt als Nachtschicht, nicht mehr als 18–19 Uhr",
    ],
  },
  {
    version: "0.4.306",
    items: [
      "Mehrere LinkedIn-Konten: jedes mit eigenem Browser-Profil, eigenen Kontakten, Kampagnen, Limits und Kontoschutz (Team und Konten)",
      "Team mit Rollen: Verwalter, Mitarbeiter und Leser melden sich am Handy mit Namen und Passwort an und sehen nur ihre Konten",
    ],
  },
  {
    version: "0.4.116",
    items: [
      "Tägliche Datensicherung: Kontakte, Kampagnen, Nachrichten und LinkedIn-Anmeldung werden automatisch gesichert (Einstellungen → Datensicherung)",
      "Wiederherstellen per Knopf, optional mit zweitem Speicherort, z. B. auf der Synology",
    ],
  },
  {
    version: "0.4.115",
    items: [
      "Mails lassen sich per Drag & Drop in Ordner ziehen, Ordner lassen sich per Drag & Drop umsortieren",
      "Eingeklappte Postfächer bleiben eingeklappt, auch nach Ordnerwechsel und Neustart",
      "Aufgeräumte Mail-Oberfläche: ruhigere Seitenleiste, kompakte Symbolleiste beim Lesen",
      "Eingeklapptes erstes Postfach: geöffnet wird der Posteingang eines aufgeklappten Postfachs; Lese-Knöpfe brechen bei schmalem Fenster um",
    ],
  },
  {
    version: "0.4.110",
    items: [
      "Alle Seiten nutzen die volle Breite, die Seitenleiste ist überall gleich",
      "Schlüssel für KI-Assistent und Lead-Finder trägst du jetzt unter Einstellungen → Zugänge ein, ohne Neustart",
      "Übersicht aufgeräumt: Begrüßung, Erste Schritte (ausblendbar), keine doppelten Kennzahlen",
      "Planer-Status zeigt „bereit“, solange keine Kampagne aktiv ist; Absendername wird aus deinem LinkedIn-Namen übernommen",
    ],
  },
  {
    version: "0.4.95",
    items: [
      "Postfach: „Alle“-Kästchen, Strg+A, Shift-Klick für Bereiche und „Alle im Ordner auswählen“; Aktionsleiste mit Gelesen/Ungelesen, Markieren, Archiv, Spam, Löschen und Verschieben",
    ],
  },
  {
    version: "0.4.90",
    items: [
      "Obere Leiste (Kampagne starten, Status, Name) ist jetzt eine feste Kopfzeile in voller Breite und verdeckt keine Überschriften mehr",
    ],
  },
  {
    version: "0.4.83",
    items: [
      "Outreach-Bot meldet sich vollständiger bei Windows an, damit es unter „Standard-Apps“ für MAILTO auswählbar ist",
    ],
  },
  {
    version: "0.4.76",
    items: [
      "Mailansicht: Spalten scrollen einzeln, der Lesebereich bleibt im Fenster sichtbar",
      "mailto-Links übernehmen jetzt auch den Mailtext",
      "Unterordner von Posteingang und Archiv stehen direkt darunter",
    ],
  },
  {
    version: "0.4.69",
    items: [
      "Windows-Benachrichtigungen bei neuen Mails und LinkedIn-Nachrichten (Klick öffnet sie), einstellbar je Kanal und Postfach unter Einstellungen",
      "Neue Mails erscheinen sofort (IMAP IDLE) statt erst nach Minuten",
      "Outreach-Bot ist als Mailprogramm in Windows eingetragen: Tray-Menü „Als Standard-Mailprogramm festlegen“, dann öffnen mailto-Links das Schreibfenster",
    ],
  },
  {
    version: "0.4.68",
    items: ["Mailprogramm füllt jetzt das ganze Fenster (Lesebereich groß), die Spaltenbreiten lassen sich mit der Maus ziehen"],
  },
  {
    version: "0.4.67",
    items: [
      "Mailprogramm: geplante Mails tragen das Sendedatum, Unterordner stehen unter ihrem Ordner, doppelte Ordner (z. B. bei GMX) werden richtig zugeordnet",
      "Mailprogramm: Postausgang öffnet sofort, Fehler beim Senden werden angezeigt, Signatur wechselt mit dem Absender",
    ],
  },
  {
    version: "0.4.54",
    items: [
      "E-Mail ist jetzt ein richtiges Mailprogramm: Postfächer mit Ordnern, Mail-Liste, Lesebereich, Suche, Ungelesen, Markieren, Archiv, Spam, Papierkorb",
      "Mails per Doppelklick im eigenen Fenster öffnen, Antworten, Weiterleiten, Anhänge herunterladen und per Ziehen anhängen",
      "Emoji-Auswahl, Signatur, Vorlagen, Rückgängig nach dem Senden, Mails für später planen und Serienmails",
    ],
  },
  {
    version: "0.4.53",
    items: ["Fehlermeldung bei der Postfach-Anmeldung zeigt nur noch die Passwortlänge, keine Zeichen daraus mehr"],
  },
  {
    version: "0.4.52",
    items: ["GMX und WEB.DE: Der Hinweis im Postfach-Formular erklärt jetzt, dass ein App-Passwort nötig ist"],
  },
  {
    version: "0.4.51",
    items: ["Postfach-Passwörter mit Leerzeichen in der Mitte werden unverändert verwendet (nur am Rand wird bereinigt)"],
  },
  {
    version: "0.4.46",
    items: ["Bei abgelehnter Postfach-Anmeldung zeigt die Meldung auch den verwendeten Benutzernamen"],
  },
  {
    version: "0.4.45",
    items: ["Postfach-Prüfung probiert verschiedene Schreibweisen des Benutzernamens durch und merkt sich die funktionierende"],
  },
  {
    version: "0.4.44",
    items: ["Postfächer: Der Anmeldename wird in der eingegebenen Groß-/Kleinschreibung an den Mailserver geschickt (wichtig z. B. bei GMX)"],
  },
  {
    version: "0.4.43",
    items: ["Bei einer abgelehnten Postfach-Anmeldung zeigt die Meldung jetzt, ob Empfang (IMAP) oder nur der Versand (SMTP) abgelehnt wird"],
  },
  {
    version: "0.4.39",
    items: ["E-Mail-Postfächer: Passwort wird von Leerzeichen befreit, ist per Auge-Symbol sichtbar, und bei abgelehnter Anmeldung werden automatisch andere Server und Ports probiert"],
  },
  {
    version: "0.4.37",
    items: ["Mehrere E-Mail-Postfächer gleichzeitig: unter Einstellungen > E-Mail-Postfächer beliebig viele eintragen (IONOS, Gmail, Outlook, GMX, web.de und mehr), nur Adresse und Passwort nötig"],
  },
  {
    version: "0.4.35",
    items: ["LinkedIn-Nachrichten werden gleich nach dem Start abgerufen (etwa eine Minute später), nicht erst nach zwei Stunden"],
  },
  {
    version: "0.4.30",
    items: ["KI-Texte nutzen jetzt standardmäßig das kleine, günstige Modell Haiku mit kurzen Antworten und sparen so Tokens"],
  },
  {
    version: "0.4.29",
    items: ["Die Inbox holt Nachrichten jetzt rund um die Uhr, unabhängig von deinen Arbeitszeiten und Tagen"],
  },
  {
    version: "0.4.26",
    items: [
      "Neuer Aufbau wie bei Waalaxy: helle Seitenleiste, die sich auf Detailseiten einklappt, und oben „Kampagne starten“",
      "Übersicht mit Begrüßung, Planer-Status, Annahme- und Antwortquote als Ringe und Diagramm der gesendeten Aktionen",
      "Kampagnen als Karten mit Status-Leiste (Laufend, Gestoppt), Detailseite mit Kopf, „Bearbeiten“-Menü und Reitern Kontakte und Analytik",
      "Kontakte mit Listen links und Seitenpanel (Infos und Verlauf) beim Klick auf einen Kontakt",
    ],
  },
  {
    version: "0.4.25",
    items: [
      "Die Inbox holt LinkedIn-Nachrichten auch am Wochenende und wenn du den Planer pausiert hast",
      "Die Einstellungen zeigen sofort, ob du bei LinkedIn angemeldet bist. Bist du es, öffnet der Knopf direkt LinkedIn statt der Anmeldeseite",
      "Die Inbox sagt dir, wenn noch kein E-Mail-Postfach eingetragen ist",
    ],
  },
  {
    version: "0.4.1",
    items: [
      "Die Versionsnummer steht jetzt unten links, und nach jedem Update erscheint dieser Hinweis",
      "Die LinkedIn-Anmeldung bleibt erhalten, auch wenn du das Programm schließt und wieder öffnest",
    ],
  },
  {
    version: "0.4.0",
    items: [
      "Die Inbox holt automatisch alle E-Mails und LinkedIn-Nachrichten, mit ganzem Verlauf",
      "Du kannst direkt aus der Inbox antworten, am PC und am Handy (Reiter „Nachrichten“)",
      "Neues Design mit Icons, Schrift und Illustrationen",
      "Updates kommen ab jetzt automatisch",
    ],
  },
];

/** Vergleicht 1.2.3 mit 1.10.0 (Zusätze wie -build.5 werden ignoriert). */
export function cmpVersion(a: string, b: string): number {
  const pa = a.split(/[-+]/)[0].split(".").map(Number);
  const pb = b.split(/[-+]/)[0].split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

// Beim Laden (vor dem Start der Hintergrunddienste) festhalten, ob schon Daten da waren
const HAD_DATA = !!db.prepare(
  "SELECT 1 FROM settings WHERE key <> 'seenVersion' UNION ALL SELECT 1 FROM contacts LIMIT 1",
).get();

/** Die vor 0.4.1 installierten Versionen haben sich nichts gemerkt; sie waren höchstens 0.4.0. */
const BEFORE_TRACKING = "0.3.0";

/** Hinweis „Update auf Version X installiert“, solange er nicht bestätigt wurde. */
export function updateNotice(current = APP_VERSION): { version: string; items: string[] } | null {
  let seen = getSetting<string | null>("seenVersion", null);
  if (!seen) {
    // Neuinstallation: kein Hinweis. Bestehende Daten: es war ein Update.
    if (!HAD_DATA) {
      setSetting("seenVersion", current);
      return null;
    }
    seen = BEFORE_TRACKING;
  }
  if (cmpVersion(current, seen) <= 0) return null;
  const items = CHANGES.filter((c) => cmpVersion(c.version, seen!) > 0 && cmpVersion(c.version, current) <= 0).flatMap((c) => c.items);
  return { version: current, items: items.length ? items : ["Kleinere Verbesserungen und Fehlerbehebungen"] };
}

export function markVersionSeen(current = APP_VERSION): void {
  setSetting("seenVersion", current);
}
