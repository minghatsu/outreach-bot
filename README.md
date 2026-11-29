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

## Installation (empfohlen)

Installer herunterladen, doppelklicken, fertig: Node.js ist dabei, es gibt ein Desktop-Symbol, ein Symbol neben der Uhr und auf Wunsch Autostart mit Windows. Die Handy-App legst du danach über den Browser auf den Startbildschirm. Schritt für Schritt in **[docs/INSTALLATION.md](docs/INSTALLATION.md)**.

## Einrichtung für Entwickler (ohne Installer)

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

**Unterwegs auf dem Handy:** über Tailscale mit Login und als installierbare App, ohne die App ins Internet zu stellen. Einrichtung in [docs/HANDY.md](docs/HANDY.md).

## Tipps für ein sicheres Konto

- Personalisierte Notizen und Nachrichten, keine Massentexte
- Alte, nicht angenommene Einladungen nach 2 bis 3 Wochen in LinkedIn zurückziehen
- Für kalte E-Mails besser eine eigene Zweit-Domain nutzen und SPF, DKIM und DMARC bei IONOS einrichten
- In Deutschland sind Werbe-E-Mails ohne Einwilligung meist unzulässig (UWG § 7); bitte für deine Zielgruppe prüfen

## E-Mail-Kampagnen über IONOS

E-Mail-Schritte laufen über dein eigenes IONOS-Postfach (SMTP smtp.ionos.de:587 für den Versand, IMAP imap.ionos.de:993 für Antworten). Die Seite **E-Mail** (http://localhost:3000/email.html) zeigt Postfächer, Versandlog, Eingang und Sperrliste.

**Versand**
- Jede Mail geht als Text plus schlichte HTML-Variante raus (abschaltbar mit `EMAIL_HTML=false`)
- Footer mit Firma und Anschrift (`SENDER_COMPANY`, `SENDER_ADDRESS`) und einem persönlichen Abmeldelink; dazu der Header `List-Unsubscribe`, damit Gmail, Outlook und Co. einen „Abmelden“-Knopf anzeigen
- **Folge-Mails im selben Verlauf:** Beginnt der Betreff eines E-Mail-Schritts mit „Re:“ (oder ist leer), wird die Mail als Antwort auf deine letzte Mail an diese Person gesendet. Ohne vorherige Mail wird das „Re:“ weggelassen, damit nichts vorgetäuscht wird
- **Mehrere Absender:** Am einfachsten unter Einstellungen > E-Mail-Postfächer > Postfach hinzufügen (Adresse und Passwort, Anbieter wird erkannt, Verbindung wird vor dem Speichern geprüft). Alternativ weitere Postfächer als `MAIL_USER_2` … `MAIL_USER_9` eintragen. Neue Kontakte werden gleichmäßig verteilt, Folge-Mails gehen immer vom selben Postfach raus. Jedes Postfach hat ein eigenes Tageslimit (`EMAIL_DAILY_LIMIT_PER_ACCOUNT`, Standard 40), zusätzlich zum Gesamtlimit in den Einstellungen
- Ungültige Adressen und Adressen auf der Sperrliste werden übersprungen. Lehnt IONOS die Anmeldung oder den Versand ab (falsches Passwort, Spam-Schutz), pausiert der Planer, statt weiter Fehler zu sammeln

**Posteingang** (alle 15 Minuten oder per Knopf „Postfach jetzt prüfen“)
- **Antwort:** Sequenz stoppt. Antworten von einer anderen Adresse derselben Person werden über den Mail-Verlauf zugeordnet
- **Abmeldung:** Antwort mit „Abmelden“, „keine weiteren E-Mails“ o. Ä. oder Klick auf den Abmeldelink. Die Adresse kommt dauerhaft auf die Sperrliste. Zitierte Footer in normalen Antworten zählen nicht als Abmeldung
- **Abwesenheitsnotiz:** wird erkannt und stoppt die Sequenz nicht (einstellbar mit `EMAIL_STOP_ON_AUTOREPLY`)
- **Unzustellbar (Bounce):** dauerhafte Fehler (5.x.x) setzen die Adresse auf die Sperrliste, vorübergehende (4.x.x) werden nur protokolliert
- Mit `EMAIL_IMAP_FOLDERS=INBOX,Spam` wird auch der Spam-Ordner geprüft

**Inbox** (http://localhost:3000/inbox.html, am Handy Reiter „Nachrichten“)
- Importiert automatisch alle E-Mails aus Posteingang und Gesendet aller Postfächer (alle 10 Minuten, beim ersten Lauf die letzten `INBOX_EMAIL_DAYS` Tage, Standard 90) und fasst sie zu Verläufen zusammen. Newsletter werden erkannt und ausgeblendet
- Holt LinkedIn-Nachrichten vorsichtig: alle 90 bis 150 Minuten, unabhängig von den Arbeitszeiten und Tagen, auch wenn du den Planer von Hand pausiert hast (nicht aber nach einer Warnung von LinkedIn), pro Lauf höchstens 10 und pro Tag höchstens 60 geöffnete Unterhaltungen, nur solche mit neuer Vorschau. Von Hand frühestens 15 Minuten nach dem letzten Abruf
- Eine neue Antwort stoppt die laufenden Sequenzen der Person
- Antworten direkt aus der Inbox: per E-Mail im selben Verlauf (ohne Kampagnen-Footer), per LinkedIn zählend gegen das Tageslimit für Nachrichten

**Bewusst nicht eingebaut:** Öffnungs-Tracking per Zählpixel. Es braucht nach § 25 TDDDG eine Einwilligung, verschlechtert die Zustellbarkeit und ist bei Apple Mail ohnehin unzuverlässig. Antworten sind die bessere Kennzahl.

### Rechtliches (kurz, keine Rechtsberatung)

- **UWG § 7 Abs. 2 Nr. 2:** Werbe-E-Mails brauchen eine vorherige ausdrückliche Einwilligung, auch gegenüber Firmen (B2B). Anders als beim Telefon reicht eine „mutmaßliche Einwilligung“ bei E-Mail nicht. Ausnahme nach § 7 Abs. 3 UWG: Bestandskunden, wenn du die Adresse beim Verkauf bekommen hast, für ähnliche eigene Produkte wirbst, nicht widersprochen wurde und du bei Erhebung und in jeder Mail auf das Widerspruchsrecht hinweist. Kaltakquise per E-Mail an Personen ohne Einwilligung ist in Deutschland deshalb abmahnfähig
- **DSGVO:** Für das Speichern und Anschreiben brauchst du eine Rechtsgrundlage (Art. 6). Hast du die Daten nicht von der Person selbst (z. B. von LinkedIn), musst du sie spätestens mit der ersten Mail informieren (Art. 14), am einfachsten mit einem Link zu deiner Datenschutzerklärung in der Signatur (`EMAIL_SIGNATURE`). Widersprüche (Art. 21) und Löschwünsche (Art. 17) sofort umsetzen: Die Sperrliste verhindert erneutes Anschreiben, den Kontakt selbst löschst du unter „Kontakte“
- **Pflichtangaben:** Name und Anschrift im Footer (§ 5 DDG), Absender und Werbecharakter nicht verschleiern, kein irreführender Betreff
- Abgemeldete Adressen nicht von der Sperrliste nehmen, außer die Person wünscht das ausdrücklich

### Zustellbarkeit

- Für Kaltakquise eine eigene Zweit-Domain mit eigenem IONOS-Postfach nutzen, damit die Hauptdomain geschützt bleibt
- Bei IONOS SPF und DKIM aktivieren und einen DMARC-Eintrag setzen (DNS-Einstellungen der Domain)
- Neue Postfächer langsam aufwärmen: in der ersten Woche 5 bis 10 Mails pro Tag, dann steigern
- Kurze, persönliche Texte ohne Bilder und mit höchstens einem Link

## Aufbau

```
src/
  server.ts     lokale Weboberfläche und API
  engine.ts     Planer und Sequenz-Logik
  limits.ts     Tages-/Wochenlimits, Arbeitszeiten, Pausen
  linkedin.ts   Browser-Steuerung (Playwright)
  email.ts      IONOS SMTP-Versand und IMAP-Antworterkennung
  email/        Absender-Postfächer, Mail-Aufbau, Einordnung eingehender Mails, API der E-Mail-Seite
  db.ts         SQLite-Datenbank (data/outreach.db)
  csv.ts        CSV-Import
  security.ts   Schutz aller Routen (nur localhost oder freigegebener Tailscale-Host)
  remote.ts     Login und Sitzungen für den Zugriff vom Handy
  templates.ts  Platzhalter {{Vorname}} und Varianten {Hallo|Hi}
public/            Oberfläche: index, campaigns, contacts, inbox, settings
public/ui/         gemeinsame Hülle (app.css, shell.js), siehe docs/UI.md
public/email.html  E-Mail-Seite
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
