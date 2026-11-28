# Outreach-Bot

Persönliches Tool für LinkedIn- und E-Mail-Kampagnen, als eigener Ersatz für Waalaxy. Es läuft lokal auf deinem Windows-Rechner und bedient LinkedIn über einen sichtbaren Browser, in dem du selbst angemeldet bist.

> **Wichtig:** Die LinkedIn-Nutzervereinbarung verbietet automatisierte Aktionen. Das gilt für dieses Tool genauso wie für Waalaxy. Es kann zu Warnungen, einer Wochensperre für Einladungen oder einer Kontosperre kommen. Das Tool senkt dieses Risiko mit niedrigen, zufälligen Limits, Arbeitszeiten, Pausen und einem automatischen Stopp bei Warnzeichen, kann es aber nicht ausschließen. Die Nutzung erfolgt auf eigenes Risiko.

## Funktionen (v0.1)

- **Kontakte:** CSV-Import (Spalten auf Deutsch oder Englisch), Duplikate per LinkedIn-URL
- **Kampagnen:** Sequenzen aus Profilbesuch, Einladung mit Notiz, Warten bis angenommen, LinkedIn-Nachricht, E-Mail und Wartezeit
- **Multichannel:** Wird eine Einladung nicht angenommen, springt die Sequenz zum nächsten E-Mail-Schritt
- **Stopp bei Antwort:** Antworten auf LinkedIn (vor jedem Follow-up geprüft) und per E-Mail (IONOS-Postfach, alle 15 Minuten)
- **Abmeldung:** Wer mit „Abmelden“ antwortet, bekommt keine E-Mails mehr
- **Planer:** eine gemeinsame Warteschlange für alle Kampagnen, Tages- und Wochenlimits, Tagesquote zufällig bei 80 bis 100 Prozent, Arbeitszeiten Mo bis Fr 9 bis 18 Uhr, 3 bis 9 Minuten Pause zwischen Aktionen, Aufwärmphase mit halben Werten
- **Sicherheitsstopp:** Bei Captcha, Sicherheitsprüfung oder Limit-Warnung pausiert der Planer, bis du ihn wieder startest

Standardlimits (in den Einstellungen änderbar):

| Aktion | pro Tag | pro Woche |
|---|---|---|
| Einladungen | 10 | 50 |
| Profilbesuche | 40 | 200 |
| LinkedIn-Nachrichten | 30 | 150 |
| E-Mails | 40 | 200 |

## Einrichtung unter Windows 11

1. **Node.js 22 LTS** installieren: https://nodejs.org (Version 22.13 oder neuer)
2. **Google Chrome** sollte installiert sein. Alternativ in `.env` `BROWSER_CHANNEL=chromium` setzen und `npx playwright install chromium` ausführen.
3. Repository herunterladen (GitHub Desktop oder `git clone`) und im Ordner eine Eingabeaufforderung öffnen:
   ```
   npm install
   copy .env.example .env
   ```
4. `.env` mit dem Editor öffnen und deine IONOS-Zugangsdaten eintragen (`MAIL_USER`, `MAIL_PASSWORD`).
5. Starten:
   ```
   npm start
   ```
6. Im Browser http://localhost:3000 öffnen.
7. Unter **Einstellungen** auf „LinkedIn-Browser öffnen und anmelden“ klicken und dich im neuen Fenster bei LinkedIn anmelden. Die Anmeldung bleibt im Ordner `data/browser-profile` gespeichert. Trag außerdem deinen LinkedIn-Namen ein und starte am besten die **Aufwärmphase**.
8. „IONOS-E-Mail testen“ klicken.

Der Rechner muss eingeschaltet sein und `npm start` laufen, solange Kampagnen arbeiten sollen. Das Browserfenster bitte nicht schließen, aber du kannst es minimieren.

## Tipps für ein sicheres Konto

- Personalisierte Notizen und Nachrichten, keine Massentexte
- Alte, nicht angenommene Einladungen nach 2 bis 3 Wochen in LinkedIn zurückziehen
- Für kalte E-Mails besser eine eigene Zweit-Domain nutzen und SPF, DKIM und DMARC bei IONOS einrichten
- In Deutschland sind Werbe-E-Mails ohne Einwilligung meist unzulässig (UWG § 7); bitte für deine Zielgruppe prüfen

## Aufbau

```
src/
  server.ts     lokale Weboberfläche und API
  engine.ts     Planer und Sequenz-Logik
  limits.ts     Tages-/Wochenlimits, Arbeitszeiten, Pausen
  linkedin.ts   Browser-Steuerung (Playwright)
  email.ts      IONOS SMTP-Versand und IMAP-Antworterkennung
  db.ts         SQLite-Datenbank (data/outreach.db)
  csv.ts        CSV-Import
  templates.ts  Platzhalter {{Vorname}} und Varianten {Hallo|Hi}
public/            Oberfläche: index, campaigns, contacts, inbox, settings
public/ui/         gemeinsame Hülle (app.css, shell.js), siehe docs/UI.md
```

Tests: `npm test`, Typprüfung: `npm run typecheck`.

## E-Mail-Finder

Sucht zu Kontakten ohne E-Mail die geschäftliche Adresse über einen Anbieter. Oberfläche: http://localhost:3000/finder.html

- **Dropcontact** (DSGVO-konform, nutzt auch das LinkedIn-Profil): `DROPCONTACT_API_KEY` in `.env`
- **Hunter.io** (braucht Vor-, Nachname und Firma bzw. Domain): `HUNTER_API_KEY` in `.env`
- Sind beide gesetzt, gewinnt Dropcontact, außer `FINDER_PROVIDER=hunter`.
- Adressen mit Vertrauenswert unter `FINDER_MIN_SCORE` (Standard 50) werden gespeichert, aber nicht beim Kontakt eingetragen.
- Die Massen-Suche hält an, wenn der Key ungültig oder das Guthaben leer ist. Bereits erfolglos gesuchte Kontakte werden übersprungen, außer „erfolglose erneut versuchen“ ist angehakt.
- Im Code: `findEmail(contact)` aus `src/finder/finder.ts` liefert die Adresse oder `null`.
