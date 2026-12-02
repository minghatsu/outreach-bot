# Release 1.0 vorbereiten (Schritt 53 und Schritt 61)

Stand: 2. Dezember 2026, nach Dauerlauf (Schritt 58) und den Runden 9 und 10. **Nichts davon ist veröffentlicht.** Es gibt kein Release, keinen Tag und keine Außenwirkung. Der Eigengebrauch ist die erste Freigabe. Veröffentlichung, Preise und Vertrieb bleiben Saschas Entscheidung.

Kurz gesagt: Das Programm ist bereit für den Laptop-Check und den Echtlauf. Die Versionsnummer bleibt bis dahin unverändert.

## 1. Versionsnummer

- Geplant: **1.0.0**.
- Heute steht in `package.json` noch `0.4.0`. Die laufende Nummer vergibt der Release-Ablauf bei jedem Merge selbst (zuletzt 0.4.307 im Änderungshinweis der App).
- Die Nummer wird absichtlich **noch nicht** erhöht. Jeder Merge, der `package.json` oder Programmcode berührt, löst sofort ein Release aus, das sich auf Saschas Laptop selbst installiert. Dieser Pull Request ändert nur Dokumente und löst deshalb nichts aus.
- Zum Freigeben sind drei Handgriffe nötig, alle in einem eigenen kleinen Pull Request:
  1. `package.json`: `"version": "1.0.0"`.
  2. `src/version.ts`: oben in `CHANGES` einen Eintrag `1.0.0` mit den Punkten aus Abschnitt 2 ergänzen. So zeigt die App nach dem Update genau diesen Text.
  3. Das Handbuch (`docs/HANDBUCH.md`, Zeile „Stand“) auf „Version 1.0“ setzen und das PDF neu erzeugen.
- Prüfen danach: Die Versionsnummer unten links in der App und der oberste Eintrag im Änderungsprotokoll zeigen beide 1.0.0.
- Die Android-App hat ihre eigene Nummer (`versionName` 1.0 im Bau-Skript). Sie bleibt davon unberührt.

## 2. Was ist neu in Version 1.0 (einfaches Deutsch)

**Kampagnen und LinkedIn**
- Kampagnen mit Profilbesuch, Einladung, Nachricht, E-Mail und Wartezeiten. Fertige Vorlagen für Kaltkontakt, Messe, Wiederaktivierung, Termin und Veranstaltung.
- Der Bot hält sich an niedrige Tageslimits und Arbeitszeiten. Auch Nachtzeiten wie 20 bis 3 Uhr gehen.
- Schutz für dein Konto: Bei sinkender Annahmequote bremst der Bot, und bei Auffälligkeiten stoppt er und sagt dir den Grund.
- Folgen, Beitrag liken, Fähigkeit bestätigen und Reaktionen auf Nachrichten sind gebaut (noch nicht am echten Konto geprüft, siehe Abschnitt 4).
- Nachrichten lassen sich für später einplanen.
- Wartet ein LinkedIn-Schritt zu lange, wird er nicht mehr nachträglich gesendet.

**Kontakte**
- Kontakte importieren: CSV, Waalaxy-Dateien, LinkedIn-Suche und Sales Navigator. Der Import-Assistent ordnet die Spalten zu, zeigt einen Fehlerbericht und lässt sich rückgängig machen.
- Listen, Tags, Notizen, Dubletten zusammenführen, E-Mail-Adressen finden.
- Sperrlisten für Personen, Firmen, Internetadressen und Stichwörter. Wer sich abmeldet, wird nie wieder angeschrieben.
- Automatische Kontaktpflege: Der Bot meldet doppelte und veraltete Kontakte.
- Große Listen (10.000 Kontakte und mehr) bleiben flüssig. Übersicht, Kalender und Editor laden nicht mehr die ganze Liste.

**Postfach und Inbox**
- Ein eigenes Mailprogramm mit mehreren Postfächern (IONOS, GMX und andere), Ordnern, Suche, Vorlagen und Senden für später.
- Eine gemeinsame Inbox für Mails und LinkedIn-Nachrichten. Antworten geht direkt von dort, am PC und am Handy. Sobald jemand antwortet, stoppt die Kampagne für diese Person.

**Berichte**
- Wochen- und Monatsberichte mit Diagrammen, als PDF und als Tabelle zum Herunterladen. Du kannst zwei Zeiträume vergleichen und Texte gegeneinander testen.

**Team**
- Mehrere LinkedIn-Konten, jedes mit eigenen Kontakten, Kampagnen und Limits.
- Rollen für Verwalter, Mitarbeiter und Leser.

**Handy, Installation und Updates**
- Das Programm hat ein eigenes Fenster, eine eigene Handy-Oberfläche und eine Android-App. Das Handy braucht dafür Tailscale.
- Der Bot aktualisiert sich selbst und geht bei einem Fehler auf die letzte gute Version zurück. Vor jedem Update macht er eine Sicherung.
- Jeden Tag gibt es eine Datensicherung. Auf einem neuen Laptop spielst du sie mit der Anleitung „Neuer Laptop“ wieder ein.
- Nach einem Stromausfall oder Absturz wird eine Nachricht, die gerade gesendet wurde, nicht doppelt verschickt. Ist unklar, ob sie raus ist, steht sie auf „Unklar, ob gesendet“.

**Aussehen und Bedienung**
- Helles und dunkles Aussehen, volle Breite, ruhige Bewegung (wer „weniger Bewegung“ eingestellt hat, sieht keine).
- Befehlsleiste mit Strg+K, Tastenkürzel in der Inbox, gut lesbare Kontraste, bedienbar mit der Tastatur.
- Hilfe und Erste Schritte in der App. Fehlermeldungen sind auf Deutsch und sagen, was du als Nächstes tun kannst.

**Sicherheit und Datenschutz**
- Der Zugriff von außen ist nur mit Anmeldung möglich. Passwörter und Schlüssel werden nie angezeigt.
- Du kannst die Daten zu einem Kontakt ansehen, exportieren und vollständig löschen. Löschfristen laufen automatisch.
- Eine Datei für Probleme enthält keine Namen und keine Zugangsdaten.

## 3. Ergebnisse der Runden 9 und 10

| Schritt | Was | Stand |
|---|---|---|
| 54 Offene Pull Requests aufräumen | Alte PRs geprüft | #190 und #245, #246, #234 sind gemergt. #209, #178, #180 sind geschlossen, ihre Reste übernimmt **#252** (noch offen). Ursache für saubere, aber nicht gemergte PRs noch nicht geklärt. |
| 55 Design mit frischen Augen | Zehn Unruhen beheben | Umgesetzt in **#250** (gemergt). |
| 56 Ladezeit | Hauptseiten messen | Umgesetzt in **#255** (gemergt). Grenzwert-Test in `src/ladezeit.test.ts`. |
| 57 Code aufräumen | Doppelten Code entfernen, CLAUDE.md | Umgesetzt in **#256** (gemergt). Verhalten unverändert. |
| 58 Dauerlauf im Testmodus | 72 Stunden, nichts gesendet | Ergebnis unten. |
| 59 bis 61 | Runde 10 | Plan in **#257** (offen). Dieser PR (Schritt 61) bereitet das Release-Dokument vor. |

**Dauerlauf (Schritt 58)**

Aufruf: `npm run dauerlauf -- --hours 72 --contacts 3000`. Nur Attrappen, nichts ging nach außen. Dauer ca. 4 Minuten.

- Doppelsendungen: **0** von 549 Sendungen.
- Wochenlimits: keine Verletzung.
- Speicher: 61 MB am Start, 57 MB nach 72 Stunden. Kein Anstieg.
- Datenbank 2,3 MB, Schreibprotokoll 4,7 MB.
- Nach dem Aufwachen (Stunde 40): 59 Aktionen in 30 Minuten bei einem Limit von 61. Kein Schub.
- Programmprotokoll: 3 Zeilen in 72 Stunden.
- 7.082 Aktionen, 3 Ruhezustand-Pausen.
- Test `src/dauerlauf.test.ts`: 5 von 5 bestanden.

Einschränkungen:
- Der Lauf wurde auf dem Stand `e9246da` gemacht. Danach kamen #255 (Ladezeit) und #256 (Aufräumen) dazu. Vor der Freigabe sollte der Lauf auf dem neuen Stand noch einmal laufen (ca. 4 Minuten).
- Ein echter Chrome und der echte Laptop konnten nicht geprüft werden. Das bleibt für den Echtlauf und den Laptop-Check.

## 4. Abnahme-Checkliste gegen Waalaxy Business

Grundlage: `docs/lueckenliste.md` (Schritt 12) und der Fahrplan. „Gebaut“ heißt: im Programm vorhanden und mit automatischen Tests geprüft. „Echt geprüft“ heißt: am echten Konto ausprobiert.

| Waalaxy-Business-Funktion | Stand | Echt geprüft |
|---|---|---|
| Kontaktlisten, Tags, Import (CSV, Waalaxy, Suche) | gebaut | zu bestätigen |
| Profilbesuch, Einladung mit und ohne Notiz, Nachricht | gebaut | zu bestätigen |
| Folgen, Beitrag liken, Fähigkeit bestätigen | gebaut, nur Trockenlauf | **nein** (Schritt 31) |
| Sales-Navigator-Import | gebaut, nur Trockenlauf | **nein** (Schritt 31) |
| Kampagnen mit Schritten, Wartezeiten, Verzweigung | gebaut | zu bestätigen |
| Texte gegeneinander testen (A/B) | gebaut | zu bestätigen |
| Kampagnenliste, Duplizieren, Kennzahlen je Kampagne | gebaut | zu bestätigen |
| Warteschlange mit Limits ansehen | gebaut | zu bestätigen (Dauerlauf: Limits halten) |
| Inbox für LinkedIn und Mail, Antworten | gebaut | zu bestätigen |
| Antwort stoppt die Kampagne | gebaut | zu bestätigen |
| E-Mail-Schritte, mehrere Postfächer, Abmeldung, Bounces | gebaut | zu bestätigen |
| E-Mail-Adressen finden | gebaut (Anbieter Dropcontact oder Hunter) | Anbieterwahl offen |
| Notizen und Nachrichtenvorlagen | gebaut | zu bestätigen |
| Zeitversetztes Senden | gebaut | zu bestätigen |
| Berichte und Export | gebaut | zu bestätigen |
| Anbindungen (Webhooks, Zapier, HubSpot, Pipedrive) | gebaut | nein, nur getestet mit Attrappen |
| Mehrere Konten, Team mit Rollen | gebaut | zu bestätigen |
| Chrome-Erweiterung | gebaut | zu bestätigen |
| Credits, Tarife, Botschafterprogramm | bewusst nicht gebaut (Geschäftsmodell von Waalaxy) | – |

Bei „zu bestätigen“ liegt noch kein ausdrücklicher Nachweis aus einem Echtlauf vor. Die Geschäftsführung bestätigt diese Zeilen beim Laptop-Check.

Abnahme für Schritt 53:
- [x] Änderungsprotokoll vollständig, ohne Fachwörter (Abschnitt 2)
- [ ] Versionsanzeige in der App stimmt mit dem Protokoll überein: **vorbereitet**, wird erst beim Freigeben umgesetzt (Abschnitt 1), damit kein Release ausgelöst wird.

Abnahme für Schritt 58:
- [x] Bericht ohne Absturz, Speicher stabil, nichts doppelt oder verloren (Abschnitt 3)
- [x] Gefundene Fehler behoben (Stand Runde 9 und 10)

## 5. Offene Punkte vor der Freigabe

| Punkt | Wer | Stand |
|---|---|---|
| Laptop-Abnahme (Schritt 48): Installer, Neustart nach Update, „Neuer Laptop“ mit Wiederherstellung | Betrieb | wartet auf Saschas Antwort zur Fernsteuerung des Laptops |
| Echtlauf Teil 2 (Schritt 31): Folgen, Liken, Bestätigen, Sales Navigator | Qualität | wartet auf Saschas Antwort, welches Profil dafür genutzt werden darf |
| Dauerlauf auf dem neuesten Stand wiederholen (siehe Abschnitt 3) | Betrieb | vor der Freigabe, ca. 4 Minuten |
| Anwaltsprüfung der Rechtstexte (`docs/recht/`) | Recht | offen, nur nötig, sobald das Programm an Dritte geht |
| PR #228 (Update-Rückfall-Test im CI) | Betrieb | offen, ändert eine Workflow-Datei, Merge durch Sascha |
| PR #252 (Reste aus #178, #180, #209) und PR #195 (Erster Start) | Produkt, Entwicklung | offen, vor 1.0 prüfen |
| PR #257 (Fahrplan Runde 10) | Produkt | offen |
| Handbuch, PDF und Erklärvideos auf Version 1.0 bringen | Support | nach der Versionsnummer (Abschnitt 1). #234 ist gemergt. |
| E-Mail-Finder: Anbieter wählen | Sascha | Empfehlung Dropcontact |

Nicht Teil von 1.0: Veröffentlichung, Preise, Vertrieb, Werbung, App-Stores. Das entscheidet Sascha später.
