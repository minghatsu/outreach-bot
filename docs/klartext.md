# Fehlertexte in Klartext (Schritt 47)

Alle Meldungen, die in der App erscheinen (PC, Handy, Push), folgen einem Muster: **Was ist passiert? Was kann ich tun?** In einfachem Deutsch, ohne Fachwörter und ohne Codes.

## Regeln

1. Kurze Sätze. Kein HTTP, SMTP, IMAP, API, URL, Token, ID, `.env`, JSON.
2. Der nächste Schritt steht dabei („Bitte … “), mit Ort in der App, z. B. „Einstellungen → Zugänge“.
3. Keine Schuldzuweisung, keine Dateipfade, keine Fehlercodes.

## Wo die Texte liegen

- `src/texte.ts`: die Regeln und die Funktion `klartext()`. Sie übersetzt Fehler von außen (Internet, Datenbank, Dateien, Mail-Server, Dienste) in Klartext. Alle Routen schicken ihre Fehler durch sie.
- Die übrigen Meldungen stehen direkt am Ort, wo der Fehler entsteht, nach denselben Regeln.
- `public/ui/shell.js` und `public/mail/mail.js` (`api()`): Verbindungsfehler und Antworten ohne Text werden dort ebenfalls in Klartext gezeigt.

## Test

`src/texte.test.ts` prüft zwei Dinge: `klartext()` macht aus Rohfehlern Klartext, und alle fest geschriebenen Fehlermeldungen im Quelltext enthalten keine Fachwörter. Kommt eine neue Rohmeldung dazu, schlägt der Test an.

## Beispiele (vorher → nachher)

| Vorher | Nachher |
|---|---|
| Bitte eine gültige E-Mail-Adresse eingeben | Die E-Mail-Adresse sieht nicht richtig aus. Bitte prüfe sie noch einmal. |
| Ungültige ID | Diese Unterhaltung gibt es nicht. Bitte lade die Seite neu. |
| Keine Verbindung zur Claude-API | Die KI ist gerade nicht erreichbar. Bitte prüfe das Internet und versuche es gleich noch einmal. |
| Kein E-Mail-Finder eingerichtet: API-Key in .env eintragen | Für die Suche nach E-Mail-Adressen fehlt der Zugang. Bitte trage ihn unter Einstellungen → Zugänge ein. |
| HTTP 404 … | Das andere Programm hat die Daten nicht angenommen (Status 404). Bitte prüfe die Internetadresse und den Zugangsschlüssel in dieser Verbindung. |
| 500 Internal Server Error | Im Outreach-Bot ist etwas schiefgelaufen. Bitte versuche es noch einmal. |
| fetch failed | Die Verbindung hat nicht geklappt. Bitte prüfe das Internet und versuche es gleich noch einmal. |
