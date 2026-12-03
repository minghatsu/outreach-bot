# Fahrplan Waalaxy-Ersatz (Stand 1.12.2026, Runde 2 ergänzt)

Erstellt von der Abteilung Produkt & Planung. Grundlage: Code im Repo (Stand main), `PRODUCT.md`, Vergleichsbilder in `waalaxy-vergleich/`, Rezensionen-Bericht vom 28.11. Nur Planung, kein Code geändert.

## Ist-Stand gegen Waalaxy Business

| Bereich | Stand |
|---|---|
| Kontakte, CSV, Waalaxy-Import, Tags/Listen, Dubletten zusammenführen | fertig |
| Kampagnen: Besuch, Einladung, Nachricht, E-Mail, Warten, Sprung bei nicht angenommener Einladung | fertig (nur 4 Aktionen, eine Verzweigung) |
| Planer mit Limits, Arbeitszeiten, Aufwärmphase, Sicherheitsstopp | fertig |
| E-Mail: mehrere Postfächer (IONOS/GMX), Bounce, Sperrliste, Abmelden | fertig |
| Inbox (Mail + LinkedIn), Antworten, Stopp bei Antwort | fertig |
| Lead-Finder (Dropcontact/Hunter), KI-Assistent, Kalender, Integrationen/Webhooks | gebaut; KI-Schlüssel fehlt noch |
| Chrome-Erweiterung (Profil, Suche, Listen) | fertig |
| Windows-Installer, Auto-Update, Handy-Oberfläche, Android-App, Push | fertig |
| Analytik (Antwort-/Annahmequote) | Anzeige vorhanden, kein Schutz, kein Bericht |

## Lücken

Gegenüber Waalaxy Business fehlen: Bedingungen in Sequenzen, weitere LinkedIn-Aktionen (Folgen, Beitrag liken, Fähigkeit bestätigen), A/B-Test, Import aus Beitrags-Reaktionen/Events/Gruppen, Wochenbericht. Gegenüber den Wünschen aus den Rezensionen fehlen: Annahmequote-Schutz, Einladungen automatisch zurückziehen, Stillstands-Wächter mit Grund, Backups.

## Schritte (Reihenfolge = Priorität)

Kreislauf je Schritt: Produkt → Design → Entwicklung → Qualität → Sicherheit → Betrieb → Abnahme → Support.

### 1. Kontoschutz
**Auftrag:** Planer drosselt selbst, wenn die Annahmequote fällt (Start 25 %). Offene Einladungen nach 14 Tagen automatisch zurückziehen, unter 500 offenen bleiben. Einladung ohne Notiz als Rückfall, Notiz-Zähler. Wer in einer Kampagne antwortet, wird in allen gestoppt; nie zweimal anschreiben. Sichtbarer Grund bei Stillstand (Wächter).
**Abnahme:**
- [ ] Fällt die Quote unter die Schwelle, sinken Einladungen sichtbar, mit Grund in der Übersicht
- [ ] Alte Einladungen werden zurückgezogen, Zähler stimmt
- [ ] Kontakt in zwei Kampagnen bekommt keine zweite Ansprache
- [ ] Steht der Planer, steht der Grund in Klartext auf der Übersicht
- [ ] Tests, Code- und Sicherheitsprüfung grün
**Abteilungen:** Produkt, Entwicklung, Qualität, Sicherheit, Betrieb (Test mit echtem Konto, Limits niedrig)

### 2. Echtlauf prüfen
**Auftrag:** Die LinkedIn-Selektoren und der Inbox-Import wurden nie gegen echtes LinkedIn und echte Postfächer geprüft. Kurzer, vorsichtiger Probelauf mit Sascha-Konto: Besuch, Einladung, Nachricht, Inbox-Abruf. Kaputte Stellen reparieren.
**Abnahme:**
- [ ] Jede der vier Aktionen einmal real erfolgreich
- [ ] Inbox zeigt echte LinkedIn- und Mail-Verläufe
- [ ] Fehlerfälle (abgemeldet, Captcha) stoppen sauber
**Abteilungen:** Qualität, Entwicklung, Betrieb, Sicherheit. *Braucht Saschas Konto, daher vorher kurz fragen (Kontozugang).*

### 3. Datensicherung
**Auftrag:** Tägliches automatisches Backup der Datenbank (data/outreach.db) mit Aufbewahrung und Wiederherstellen per Knopf. Ablage lokal, optional zweiter Ordner.
**Abnahme:**
- [ ] Backup läuft täglich, alte werden aufgeräumt
- [ ] Wiederherstellung getestet, Daten identisch
- [ ] Anleitung im Handbuch
**Abteilungen:** Betrieb, Entwicklung, Qualität, Support

### 4. Sequenzen ausbauen
**Auftrag:** Bedingungen (angenommen / geantwortet / E-Mail vorhanden), neue Aktionen Folgen, Beitrag liken, Fähigkeit bestätigen (jeweils mit eigenem Limit und Aufwärmphase), A/B-Varianten mit Auswertung.
**Abnahme:**
- [ ] Editor baut Wenn-dann-Schritte, Handy und PC
- [ ] Neue Aktionen im Planer mit Limit und Sicherheitsstopp
- [ ] Auswertung zeigt Gewinner-Variante
**Abteilungen:** Produkt, Design, Entwicklung, Qualität, Sicherheit (jede neue Aktion erhöht das Sperrrisiko)

### 5. Mehr Import-Quellen (umgesetzt)
**Auftrag:** Über die Chrome-Erweiterung auch Personen aus Beitrags-Reaktionen/Kommentaren, Events und Gruppen übernehmen. Sales Navigator-Listen sind vorbereitet (Entscheidung Sascha 1.12.: alles machen).
**Abnahme:**
- [x] Je Quelle ein Import mit Tags (Test mit nachgebauten Seiten, `src/extension/sources.test.ts`); gegen echtes LinkedIn und echten Sales Navigator noch nicht gelaufen
- [x] Dubletten werden erkannt (Adresse, bei Sales-Navigator-Kennung zusätzlich Name und Firma)
- [x] Tageslimit fürs Blättern/Scrollen (30 Seiten)
**Abteilungen:** Entwicklung, Qualität, Design

### 6. Berichte und Analytik
**Auftrag:** Wochenbericht (Antworten, Annahmequote, Termine, Fehler) in der App und als Push. Kampagnenvergleich. Kontingentanzeige je Aktion.
**Abnahme:**
- [ ] Bericht kommt wöchentlich ohne Zutun
- [ ] Zahlen stimmen mit der Datenbank überein
**Abteilungen:** Produkt, Design, Entwicklung, Qualität

### 7. KI-Assistent fertigstellen
**Auftrag:** Anthropic-Schlüssel eintragen (Sascha, Einstellungen → Zugänge), KI-Vorschläge im Planer prüfen, kleines Modell, kurze Texte.
**Abnahme:**
- [ ] Vorschlag erscheint in Kampagne und Inbox
- [ ] Kosten pro Text gering und sichtbar
**Abteilungen:** Entwicklung, Qualität, Produkt (Texte). *Braucht Saschas Schlüssel (Kontozugang).*

### 8. Mail-Ansicht abschließen
**Auftrag:** Laufende Skill-Runden zu Ende führen (Runde 3: review/remove/improve-animations, pick-ui-library, learn-taste).
**Abnahme:**
- [ ] Alle Runden gemergt, Handy und PC flüssig
**Abteilungen:** Design, Entwicklung, Qualität

### 9. Handbuch
**Auftrag:** Kurze deutsche Anleitung (Installation, erste Kampagne, Sicherheit, Backup, Handy). Nach Schritt 1 bis 4 aktualisieren.
**Abnahme:**
- [ ] Sascha kann jeden Punkt ohne Rückfrage nachvollziehen
**Abteilungen:** Support, Produkt (Texter)

### 10. Mehrere Konten und Team (Entscheidung Sascha 1.12.: alles bauen) — gebaut, siehe docs/KONTEN-TEAM.md
**Auftrag:** Mehrere LinkedIn-Konten und mehrere Nutzer mit Rollen, getrennte Daten, je Konto eigene Limits und Browser-Sitzung. Sales Navigator-Import ist mit drin (Schritt 5).
**Abnahme:**
- [ ] Zweites Konto läuft getrennt mit eigenen Limits
- [ ] Nutzer sehen nur ihre Daten, Rollen greifen
- [ ] Sicherheitsprüfung (Zugriff, Trennung) grün
**Abteilungen:** Produkt, Design, Entwicklung, Qualität, Sicherheit, Betrieb

### 11. Kommerzialisierung vorbereiten (Entscheidung Sascha 1.12.: alles machen, da Eigengebrauch offen)
Reihenfolge: erst Recht und Recherche, dann Rest. Nichts wird veröffentlicht, ohne dass Sascha zustimmt.
- **Recht:** Datenschutzerklärung, Einwilligungen, AVV, Lizenzvertrag/AGB, Beschäftigtendatenschutz, Impressum. Hinweis: vor dem Start prüft ein Fachanwalt. Wichtig: LinkedIn-Nutzungsbedingungen verbieten Automatisierung, das gehört in die Risikoprüfung.
- **Recherche:** Markt, Wettbewerb, Preise, Förderung.
- **Vertrieb:** Preiskalkulation, Angebote, Präsentation, Akquise-Mail-Entwürfe (Versand nur mit Freigabe).
- **Marketing:** Website, Flyer, Social-Media-Entwürfe.
**Abnahme:**
- [ ] Alle Texte und Entwürfe liegen als Dateien vor, nichts ist veröffentlicht oder versendet
- [ ] Rechtstexte als Entwurf markiert, Anwalt-Prüfung vermerkt
**Abteilungen:** Recht, Recherche, Vertrieb, Marketing, Produkt

## Entscheidungen von Sascha (1.12.)
Sales Navigator, Mehrkonto/Team sowie Marketing, Vertrieb und Recht: alles machen, weil noch offen ist, ob es beim Eigengebrauch bleibt. Veröffentlichung nach außen, Versand an Dritte und Kosten bleiben weiter freigabepflichtig.

# Runde 2 (1.12.2026)

Schritte 1 bis 11 sind erledigt. Runde 2 schließt die bekannten offenen Punkte. **Saschas Priorität (1.12.): gutes Design und fehlerfreier Code vor neuen Funktionen.** Darum gilt für jeden Schritt: echte Läufe der Skills code-review und security-review am Diff (nicht nur Durchsicht), Design-Abnahme mit impeccable und emil-design-eng samt Screenshots für Handy und PC. Die Qualitätsoffensive (Schritt 18) rückt direkt hinter Schritt 13 vor Schritt 14 bis 17. Reihenfolge = Priorität, höchstens zwei Schritte gleichzeitig. Jeder Schritt läuft über einen eigenen Pull Request (Branch `claude/...`), Auto-Merge bei Grün. Echte Aktionen an fremden LinkedIn-Profilen nur mit Saschas Freigabe.

### 12. Lückenabgleich gegen Waalaxy Business (erledigt, siehe docs/lueckenliste.md)
**Auftrag:** Bilder in `waalaxy-vergleich/` Funktion für Funktion mit dem Stand im Repo vergleichen. Ergebnis: `docs/lueckenliste.md` mit Rang (wichtig / nützlich / egal), Aufwand und Risiko. Neue Lücken kommen als Schritt 17 ff. in diesen Fahrplan.
**Abnahme:**
- [ ] Jede Übersicht der sechs Bilder ist abgehakt (vorhanden, teilweise, fehlt)
- [ ] Fehlendes ist priorisiert und im Fahrplan eingetragen
**Abteilungen:** Recherche (Leitung deep-research), Produkt

### 13. Konten durchziehen (Folge von Schritt 10) — gebaut, siehe docs/KONTEN-TEAM.md
**Auftrag:** Inbox, Mail-Abruf, Kalender und Berichte arbeiten je Konto getrennt. Konto-Umschalter in der Oberfläche (PC und Handy), Zahlen und Limits pro Konto.
**Abnahme:**
- [x] Nachrichten, Termine und Berichte von Konto A erscheinen nicht bei Konto B (Tests in `src/accounts-inbox.test.ts`)
- [x] Umschalter funktioniert auf Handy und PC (lädt Inbox, Kalender und Berichte neu)
- [x] Sicherheitsprüfung (Trennung der Daten) grün
**Abteilungen:** Entwicklung, Qualität, Sicherheit, Design

### 14. Barrierefreiheit und Geschwindigkeit
**Auftrag:** Prüfung mit web-quality-skills (accessibility, performance): Kontraste, Tastaturbedienung, Beschriftungen, Zielgrößen auf dem Handy, Ladezeit großer Kontaktlisten. Gefundene Mängel beheben.
**Abnahme:**
- [ ] Keine schweren Mängel in der Barrierefreiheitsprüfung
- [ ] Kontaktliste mit 10.000 Einträgen bleibt flüssig
- [ ] Tests grün
**Abteilungen:** Design, Qualität (Leitung code-review), Entwicklung

### 15. Echtlauf Teil 2 (Folgen, Liken, Bestätigen, Sales Navigator)
**Auftrag:** Die in Schritt 4 und 5 gebauten Aktionen am echten LinkedIn prüfen, vorsichtig und mit niedrigen Limits. *Braucht Saschas ausdrückliche Freigabe für Aktionen an fremden Profilen; die Frage kommt gebündelt und einmalig, sobald Schritt 12 bis 14 stehen.* Bis dahin nur Trockenlauf gegen nachgebaute Seiten.
**Abnahme:**
- [ ] Je Aktion ein Erfolg am echten Konto, Fehlerfälle stoppen sauber
- [ ] Sales-Navigator-Import liefert echte Listen
**Abteilungen:** Qualität, Entwicklung, Sicherheit, Betrieb

### 16. Erklärvideos
**Auftrag:** Kurze deutsche Videos (hyperframes) zu: Installation, erste Kampagne, Handy-App, Sicherheit. Einbindung im Handbuch. Nichts wird veröffentlicht.
**Stand 1.12.:** Fünf Videos (Installation, erste Kampagne, Mail und Inbox, Handy-App, Sicherheit) liegen unter `docs/videos` (je unter 70 Sekunden, ohne Ton, mit Untertiteln, aus der Beispiel-App ohne echte Daten). Handbuch und PDF sind auf dem aktuellen Stand und verweisen auf sie.
**Abnahme:**
- [x] Vier Videos unter zwei Minuten liegen als Dateien vor (es sind fünf)
- [x] Handbuch verweist auf sie
**Abteilungen:** Support, Design, Produkt (Texter)

### 17. Notizen und Vorlagen-Bibliothek (aus Schritt 12)
**Auftrag:** Notizen je Kontakt im Seitenpanel (Reiter, speichern, im Verlauf sichtbar). Bibliothek eigener Nachrichtenvorlagen: speichern, auswählen, in Sequenz oder Antwort einfügen.
**Abnahme:**
- [x] Notiz am Kontakt anlegen, bearbeiten, löschen, auf Handy und PC
- [x] Vorlage aus der Bibliothek lässt sich im Editor und in der Inbox einfügen
- [x] Tests, Code- und Sicherheitsprüfung grün (Sicherheitsprüfung von Hand am Diff, siehe unten)
**Abteilungen:** Produkt, Design, Entwicklung, Qualität
**Stand 1.12.:** Notizen in Pull Request #176, Vorlagen-Bibliothek im Folge-Pull-Request. Der Skill security-review prüft weiter den Ordner der Sitzung statt `origin/main...HEAD` (und bricht ab, wenn der Ordner kein Repo ist); der Diff wurde von Hand geprüft.

### 18a. Design-Leitfaden (Recherche vor Design, Sascha 1.12.)
**Auftrag:** Vorgabe: minimalistisch, modern, vor allem intuitiv. Die Abteilung Recherche (deep-research, Mobbin-Vorbilder) untersucht gute Outreach-, CRM- und Mail-Oberflächen und schreibt `docs/design-leitfaden.md` (Prinzipien, Beispiele, Muster für Navigation, Listen, Detailansicht, Formulare, Leerzustände, Handy). Die Abteilung Design nutzt ihn als Grundlage für Schritt 18.
**Abnahme:**
- [ ] Leitfaden mit konkreten Mustern und Quellen liegt vor
- [ ] Design-Abteilung hat ihn für das Audit übernommen
**Abteilungen:** Recherche, danach Design

### 18. Qualitätsoffensive (vorgezogen, nach Schritt 13)
**Auftrag:** (1) Testabdeckung erhöhen (webapp-testing, run): Lücken in Planer, Inbox, Kampagnen-Editor, Konten, Mail; Browser-Tests der Hauptwege auf Handy- und PC-Größe. (2) Fehlersuche (diagnosing-bugs) über alle Seiten: Konsolenfehler, tote Knöpfe, Leerzustände, Fehlermeldungen, Ladezustände. (3) Design-Audit (impeccable, emil-design-eng) aller Seiten auf Handy und PC mit Umsetzung der Funde, auch größere Umbauten des Designs sind ausdrücklich erlaubt (Sascha 1.12.): Abstände, Typografie, Kontrast, Animationen, einheitliche Bausteine.
**Abnahme:**
- [ ] Testabdeckung der Kernmodule messbar höher (Zahl vorher/nachher im Bericht)
- [ ] Keine Konsolenfehler und keine toten Knöpfe auf allen Seiten
- [ ] Screenshots vorher/nachher aller Seiten, Handy und PC, Funde abgearbeitet
- [ ] code-review und security-review gelaufen, Funde behoben
**Abteilungen:** Qualität (Leitung code-review), Design (Leitung impeccable + emil-design-eng), Entwicklung, Sicherheit

### 19. Emoji-Reaktionen auf LinkedIn-Nachrichten (Wunsch Sascha 1.12.)
**Auftrag:** In der Inbox lassen sich einzelne LinkedIn-Nachrichten mit Emojis beantworten (Daumen hoch und die weiteren Reaktionen von LinkedIn): am PC beim Überfahren, am Handy per langem Drücken. Die Reaktion wird wirklich bei LinkedIn gesetzt und lässt sich zurücknehmen. Reaktionen des Gegenübers erscheinen an der Nachricht. Umsetzung nach dem Design-Umbau der Inbox (Schritt 18), mit Limit und Zufallspausen wie bei den anderen Aktionen.
**Abnahme:**
- [ ] Reaktion setzen und zurücknehmen funktioniert, Anzeige auf Handy und PC
- [ ] Fremde Reaktionen werden beim Abruf übernommen
- [ ] Echttest nur in einer Unterhaltung, die Sascha selbst gehört (mit seiner Freigabe der Unterhaltung)
- [ ] Tests, Code- und Sicherheitsprüfung grün, Screenshots Handy und PC
**Abteilungen:** Produkt, Design, Entwicklung, Qualität, Sicherheit
**Stand 1.12. (Entwicklung):** Umgesetzt. Sechs Reaktionen (👍 ❤️ 😂 👏 😮 😢), setzen und zurücknehmen über `POST /api/inbox/conversations/:id/messages/:mid/react`, eigenes Tageslimit `react` (25 am Tag, 120 pro Woche, Zufallspausen wie bei den anderen Aktionen, Zurücknehmen zählt nicht). PC: Knopf beim Überfahren der Nachricht, Chips unter der Blase. Handy: Nachricht gedrückt halten, Tipp auf das eigene Chip nimmt zurück. Der Abruf übernimmt Reaktionen von LinkedIn (`inbox_reactions`). Tests in `src/reactions.test.ts` laufen gegen eine nachgebaute Seite. **Offen:** Echttest in einer Unterhaltung, die Sascha selbst gehört (Auswahl der Unterhaltung steht bei Sascha); LinkedIns echte Seitenstruktur ist noch nicht geprüft, Auswahl der Knöpfe und Chips ist über Beschriftungen und Klassenteile gelöst und ggf. anzupassen.

**Stand 1.12. (Design Teil 2):** Umgesetzt in den Pull Requests #162 bis #165 (Basis, Übersicht, Kontakte, Mail nach Jahr/Monat, Kampagnen, Einstellungen) und #168 bis #171: Kampagnen-Editor mit zugeklappten Schritten, Ziehgriff und Autospeichern (#168), Fehler „Neue Mail ohne Postfach“ (#169), echte Handy-Ansichten statt „geht am PC“ für Kampagnen, Kontakte und Termine (#170), Warteschlange, Inbox, Kalender, KI, Integrationen, Berichte im neuen Stil (#171). Browser-Tests der Hauptwege (PC und Handy) stehen in `src/ui-smoke.test.ts`. Hinweis: Der Skill security-review prüft den Ordner der Sitzung, nicht den Branch; für Branches in eigenen Arbeitsordnern wurde der Diff von Hand geprüft. Offen: Wischaktionen und Kürzel in der Inbox, Befehlsleiste (Strg+K).

Nach jedem Schritt kurzer Rückblick der Leitungen. Neue Lücken aus Schritt 12 werden hier als Schritt 17 ff. angehängt.

# Runde 3 (Entwurf 1.12.2026, Produkt & Planung)

Leitlinie von Sascha: gutes Design und fehlerfreier Code vor neuen Funktionen. Jeder Schritt wird von der zuständigen Rolle in ihrem eigenen Thread bearbeitet, die Leitung prüft dort. Reihenfolge = Priorität.

### 20. Selektoren-Wächter für LinkedIn
**Auftrag:** LinkedIn ändert seine Seiten. Ein Selbsttest prüft täglich (ohne Aktion an fremden Profilen, nur lesend am eigenen Konto), ob alle Selektoren noch greifen, und meldet Abweichungen als Push mit Klartext. Betroffene Aktion pausiert sauber, statt falsch zu klicken.
**Abnahme:**
- [ ] Selbsttest läuft täglich je Konto, Ergebnis sichtbar in Einstellungen
- [ ] Bei Abweichung: Push, Aktion pausiert, Grund in Klartext auf der Übersicht
- [ ] Tests mit nachgebauten, absichtlich veränderten Seiten
**Abteilungen:** Entwicklung, Qualität, Sicherheit, Betrieb

**Stand 1.12. (Entwicklung):** Umgesetzt in `src/watchdog.ts`. Einmal am Tag je angemeldetem Konto (zur Arbeitszeit, nicht bei pausiertem Planer) lädt der Bot nur lesend Posteingang, erste Unterhaltung, „Gesendete Einladungen“ und das eigene Profil und prüft sieben Stellen: Unterhaltungsliste, Nachrichtenverlauf, Nachrichtenfeld, Senden-Knopf, Reaktionen, Zurückziehen-Knopf, Profilseite. Fehlt eine Stelle, die da sein müsste, wird sie nach einer zweiten Prüfung als „umgebaut“ gemeldet (Push und Windows-Meldung, nur einmal je Ausfall); nur die betroffene Funktion hält an (Planer überspringt den Schritt, Inbox-Antwort und -Reaktion melden den Grund, Abruf und Zurückziehen warten) und die Übersicht nennt den Grund in Klartext. Leere Konten (keine Unterhaltung, keine Einladung) gelten als „nicht prüfbar“, nie als Fehler. Ein Ausfall bleibt gesperrt, bis die Stelle wieder gesehen wird. Bei Anmeldeseite oder Warnung von LinkedIn pausiert der Planer wie sonst. In den Einstellungen: Ergebnis, „Jetzt prüfen“, „Trotzdem weitermachen“ je Stelle. Tests: `src/watchdog.test.ts`, `src/watchdog-engine.test.ts` mit nachgebauten, absichtlich veränderten Seiten. **Grenzen:** Den Vernetzen-Knopf und den Einladungsdialog bei fremden Profilen sowie Folgen, Liken und Fähigkeiten sieht der Test nicht, weil er nie fremde Profile anfasst. Die Selektoren sind aus `linkedin.ts` übernommen und noch nie gegen echtes LinkedIn gelaufen; ein erster Lauf am eigenen Konto zeigt, ob die Prüfstellen stimmen.


### 21. Erster Start und Hilfe in der App
**Auftrag:** Geführte Einrichtung beim ersten Start (LinkedIn verbinden, Postfach, erste Kampagne) in einem ruhigen Ablauf, kurze Hilfetexte an schwierigen Stellen (Limits, Sicherheitsstopp), gute Leerzustände. Texte mit stop-slop geprüft.
**Abnahme:**
- [ ] Neue Installation führt ohne Handbuch zur ersten Kampagne
- [ ] Jede Seite hat einen sinnvollen Leerzustand
- [ ] Screenshots Handy und PC, Tests grün
**Abteilungen:** Produkt (Texte), Design, Entwicklung, Qualität, Support

### 22. Datenschutz-Funktionen
**Auftrag:** Auskunft und Löschung je Kontakt (Export aller Daten einer Person, endgültig löschen inklusive Nachrichten und Notizen), Aufbewahrungsfristen einstellbar, Protokoll der Löschungen. Grundlage für die spätere Kommerzialisierung (Schritt 11).
**Abnahme:**
- [ ] Export und Löschung je Person funktionieren, alles Zugehörige verschwindet
- [x] Aufbewahrungsfrist löscht automatisch, Protokoll vorhanden
- [ ] DSGVO- und Sicherheitsprüfung grün
**Abteilungen:** Sicherheit & Datenschutz, Recht (Prüfung), Entwicklung, Qualität

### 23. Update-Sicherheit
**Auftrag:** Automatisches Update mit Rückfall: schlägt der Start nach einem Update fehl, kehrt die App selbst zur letzten funktionierenden Version zurück und meldet es. Datensicherung vor jedem Update.
**Abnahme:**
- [x] Absichtlich kaputtes Update wird zurückgerollt, App läuft weiter
- [x] Vor jedem Update liegt eine Sicherung
**Abteilungen:** Betrieb, Entwicklung, Qualität

### 24. Teamansicht und Rechte feinschleifen
**Auftrag:** Nutzerführung bei Team und Konten vereinfachen (Rollen in Klartext, Einladungslink statt Passwort-Weitergabe prüfen), Aktivitätsprotokoll je Nutzer.
**Abnahme:**
- [x] Rolle wechseln, sperren und Konto zuweisen in höchstens drei Klicks
- [x] Aktivitätsprotokoll zeigt wer was wann getan hat
**Abteilungen:** Produkt, Design, Entwicklung, Sicherheit

# Runde 4 (2.12.2026, Produkt & Planung)

Fokus (Sascha): gutes, minimalistisches Design und kaum Bugs, danach fehlende Waalaxy-Business-Funktionen. Jede Aufgabe läuft im Thread ihrer Rolle, die Leitung prüft dort. Höchstens zwei gleichzeitig. Reihenfolge = Priorität. Jeder Schritt: echter Lauf von code-review und security-review am Diff, Screenshots Handy und PC.

### 25. Fehlerjagd (Qualität)
**Auftrag:** Browser-Tests in die CI aufnehmen (Playwright im Workflow installieren), damit jeder PR die Hauptwege auf Handy und PC prüft. Danach systematische Fehlersuche (diagnosing-bugs): Randfälle in Planer, Inbox-Abruf, Import, Konten, Mail; leere und sehr große Datenmengen; Netzabbrüche; doppelte Klicks. Bekannte Reste: seitlicher Überstand von etwa 4 px im Kampagnen-Editor am Handy, tsc-Fehler in src/mailclient/imap.ts lokal.
**Abnahme:**
- [ ] CI führt die Browser-Tests aus und ist grün
- [ ] Mindestens 20 neue Randfall-Tests, jeder gefundene Fehler mit Test behoben
- [ ] Keine Konsolenfehler auf allen Seiten, kein seitliches Scrollen am Handy
**Abteilungen:** Qualität (Leitung code-review), Betrieb (CI), Entwicklung

**Stand 2.12. (Qualität, Fehlerjagd):** Gefunden und behoben, jeweils mit Test in `src/randfaelle.test.ts` (36 neue Tests): Einstellungen (Tageslimits, Arbeitszeit, Pausen) wurden ungeprüft gespeichert; Aufwärmphase mit Unsinn ergab ein ungültiges Datum; Wartezeit und Texte in Kampagnen-Schritten wurden nicht geprüft; Kampagnenname leer oder falscher Typ; Kontaktimport ohne Sammelbuchung, kaputte E-Mails, echte Datenbankfehler als „anderes Konto“ verschluckt; Adressen `m.linkedin.com`, Profilnamen mit Leerzeichen, CSV mit Tabulator; ungültiges JSON erzeugte Stapelprotokolle. Zufallsprüfung aller 94 Schreib-Routen: keine Serverfehler. **Offen:** Browser-Tests in der CI (PR #190), 4-px-Überstand im Kampagnen-Editor am Handy.

### 26. Design-Feinschliff (Design)
**Auftrag:** Zweiter Durchgang mit impeccable und emil-design-eng nach dem Umbau: Dunkelmodus auf allen Seiten gleich ruhig, Abstände und Typografie vereinheitlichen, Leerzustände, Ladezustände (Skelette statt Drehräder), kurze sinnvolle Bewegungen mit Rücksicht auf reduzierte Bewegung, Handy-Vorlagenverwaltung als eigene Seite, Inbox-Wischaktionen, Tastaturkürzel und Befehlsleiste (Strg+K).
**Abnahme:**
- [ ] Alle Seiten in Hell und Dunkel, PC und Handy, Screenshots vorher/nachher
- [ ] Befehlsleiste öffnet jede Seite und die häufigsten Aktionen
- [ ] Keine Abweichung von den Bausteinen aus DESIGN.md
**Abteilungen:** Design (Leitung impeccable + emil-design-eng), Entwicklung, Qualität

### 27. Fertige Kampagnenvorlagen (Produkt)
**Auftrag:** Bibliothek mit fertigen, deutschsprachigen Sequenzen (Kaltkontakt B2B, Messe-Nachfassen, Wiederaktivierung, Terminvereinbarung, Veranstaltungs-Einladung) mit sinnvollen Wartezeiten, Bedingungen und Platzhaltern. Auswahl beim Anlegen einer Kampagne mit Vorschau. Texte mit stop-slop geprüft, keine Versprechen, die Sascha nicht halten kann.
**Abnahme:**
- [ ] Mindestens fünf Vorlagen, jede startklar nach Auswahl der Kontakte
- [ ] Vorschau und Anpassen im Editor auf Handy und PC
**Abteilungen:** Produkt (Texte), Design, Entwicklung, Qualität

### 28. Nachrichten zeitversetzt senden (Waalaxy-Lücke)
**Auftrag:** In der Inbox LinkedIn-Antworten und Mails für später planen (Uhrzeit wählen, Liste geplanter Nachrichten, abbrechen). Der Planer sendet im Rahmen der Limits und Arbeitszeiten.
**Abnahme:**
- [ ] Geplante Nachricht geht zur gewählten Zeit raus oder wartet sichtbar mit Grund
- [ ] Abbrechen und Ändern bis kurz vor dem Versand
**Abteilungen:** Entwicklung, Design, Qualität, Sicherheit

### 29. Sperr- und Ausschlusslisten (Waalaxy-Lücke)
**Auftrag:** Import von Sperrlisten (CSV: Personen, Firmen, Domains), Firmen-Ausschluss in Kampagnen, Warnung beim Hinzufügen gesperrter Kontakte, Abgleich mit „Nicht kontaktieren“.
**Abnahme:**
- [ ] Gesperrte Personen, Firmen und Domains erhalten nie eine Ansprache
- [ ] Import mit Zählung (neu, schon vorhanden, ungültig)
**Abteilungen:** Entwicklung, Qualität, Sicherheit & Datenschutz

### 30. Automatische Kontaktpflege (Waalaxy-Lücke)
**Auftrag:** Kontakte nach Annahme einer Einladung automatisch mit Profildaten anreichern (Position, Firma, Ort), Dubletten-Hinweis, Status-Automatik (angenommen, geantwortet, Termin) mit Regeln, die Sascha pro Konto anschalten kann. Ausgang an Webhooks und Integrationen bleibt wie in Schritt 4.
**Abnahme:**
- [ ] Profildaten erscheinen nach Annahme ohne Zutun, Limits eingehalten
- [ ] Regeln sind je Konto schaltbar und im Protokoll sichtbar
**Abteilungen:** Entwicklung, Qualität, Sicherheit, Produkt

# Runde 5 (2.12.2026, Produkt & Planung)

Rückblick Runde 4: 25 Fehlerjagd (#202, #204, #207), 26 Design-Feinschliff (#201, #206), 27 Kampagnenvorlagen (#205, #208), 28 zeitversetzt senden (#213), 29 Sperrlisten (#210, #212), 30 Kontaktpflege (#211) sind gemergt. Aus Runde 2 und 3 sind alle Schritte außer dem Echtlauf (15) erledigt. Priorität bleibt: Design und fehlerfreier Code vor neuen Funktionen. Höchstens zwei bis drei Rollen gleichzeitig.

### 31. Echtlauf Teil 2 mit Freigabe (Qualität, Betrieb)
**Auftrag:** Folgen, Liken, Fähigkeit bestätigen, Sales-Navigator-Import und Emoji-Reaktionen einmal am echten Konto prüfen. Die Geschäftsführung stellt Sascha dafür eine einzige, gebündelte Frage (welches Profil, welche Unterhaltung; nur eigene oder ausdrücklich freigegebene). Ohne Freigabe bleibt es bei den Trockenläufen.
**Abnahme:**
- [ ] Je Aktion ein dokumentierter Erfolg oder eine behobene Abweichung
- [ ] Selektoren-Wächter zeigt danach grün
- [ ] Keine Aktion an Profilen ohne Freigabe
**Abteilungen:** Qualität, Entwicklung, Sicherheit, Betrieb

### 32. Gesamtprüfung Sicherheit und Datenschutz (Sicherheit)
**Auftrag:** Ein echter security-review-Lauf am gesamten Stand main in einem Thread mit Repo-Checkout (nicht in Teil-Agenten), dazu DSGVO-Prüfung von Konten, Notizen, Löschprotokoll, Sperrlisten, zeitversetztem Senden und Kontaktpflege. Funde als PR beheben.
**Abnahme:**
- [ ] Bericht mit Funden nach Schwere, alle schweren behoben
- [ ] Rechte-Matrix (Inhaber, Verwalter, Mitarbeiter, Leser) per Test belegt
**Abteilungen:** Sicherheit & Datenschutz (Leitung security-review), Entwicklung, Qualität

### 33. Design-Abnahme der Handy-App (Design)
**Auftrag:** Die Android-App und die Handy-Oberfläche im Alltag prüfen: Push-Texte, Offline-Seite, Ladezeiten über Tailscale, Daumenbereich, Dunkelmodus, Schriftgrößen des Systems (große Schrift), Hoch- und Querformat. Die Funde beheben.
**Abnahme:**
- [ ] Screenshots Handy (klein, groß, große Schrift) ohne Abschneiden
- [ ] Push-Texte kurz und eindeutig
**Abteilungen:** Design (Leitung impeccable + emil-design-eng), Entwicklung, Qualität

### 34. Import-Assistent (Waalaxy-Lücke)
**Auftrag:** Beim CSV- und Waalaxy-Import: Spalten zuordnen, Vorschau der ersten Zeilen, Hinweise zu ungültigen Zeilen, Fehlerbericht zum Herunterladen, Rückgängig für den letzten Import.
**Abnahme:**
- [ ] Import mit falschen Spaltennamen gelingt über die Zuordnung
- [ ] Fehlerbericht nennt Zeile und Grund
- [ ] Rückgängig entfernt genau die Kontakte dieses Imports
**Abteilungen:** Produkt, Design, Entwicklung, Qualität

### 35. Berichte exportieren und vergleichen (Produkt)
**Auftrag:** Wochen- und Kampagnenbericht als PDF und CSV exportieren, A/B-Auswertung und Kampagnenvergleich mit klaren Diagrammen (Skill dataviz), Zeitraum wählbar, je Konto.
**Abnahme:**
- [ ] Export stimmt mit den Zahlen der Oberfläche überein
- [ ] Diagramme lesbar in Hell und Dunkel, Handy und PC
**Abteilungen:** Produkt, Design, Entwicklung, Qualität

### 36. Dauerlauf-Test (Betrieb, Qualität)
**Auftrag:** Der Planer läuft tagelang auf dem Laptop. Dauertest mit simulierten Daten (viele Kontakte, viele Aktionen): Speicher, Datenbankgröße, Logdateien (Rotation), Neustart nach Absturz, Zeitumstellung, Laptop im Ruhezustand.
**Abnahme:**
- [ ] 72-Stunden-Lauf ohne Speicherwachstum über Schwelle, Logs begrenzt
- [ ] Nach Ruhezustand und Neustart setzt der Planer sauber fort, keine doppelten Aktionen
**Abteilungen:** Betrieb (Leitung run), Qualität, Entwicklung

# Runde 6 (2.12.2026, Produkt & Planung)

Rückblick Runde 5: 32 Gesamtprüfung Sicherheit (#216), 33 Design Handy-App (#215), 34 Import-Assistent (#217), 35 Berichte exportieren (#218, #219), 36 Dauerlauf (#220, #221) sind in main. 31 Echtlauf Teil 2 wartet auf Saschas Freigabe; Sascha will ausdrücklich keinen Emoji-Echttest, der entfällt. Priorität bleibt: Design und Fehlerfreiheit vor neuen Funktionen. Höchstens zwei bis drei Rollen gleichzeitig.

### 37. Gesamt-Design-Audit mit frischem Blick (Design)
**Auftrag:** Alle Seiten und Dialoge noch einmal Hell und Dunkel, PC und Handy durchgehen (impeccable, emil-design-eng): einheitliche Abstände, Mikrotexte in einfachem Deutsch (stop-slop), Fokusrahmen, Hover- und Druckzustände, Fehlermeldungen, leere und volle Listen, Dialoge. Neue Seiten aus Runde 4 und 5 (Import-Assistent, Berichte, Sperrlisten, Kontaktpflege, zeitversetztes Senden) besonders prüfen. Funde umsetzen, größere Umbauten sind erlaubt.
**Abnahme:**
- [ ] Screenshots aller Seiten vorher/nachher, Hell und Dunkel, Handy und PC
- [ ] Keine Abweichung von DESIGN.md, keine unübersetzten oder technischen Texte
**Abteilungen:** Design (Leitung impeccable + emil-design-eng), Produkt (Texte), Qualität

### 38. Tiefentests der Kernlogik (Qualität)
**Auftrag:** Planer, Limits, Sequenzbedingungen, Sperrlisten, Konten-Trennung und zeitversetztes Senden mit zufallsbasierten Tests (viele Eingaben, Zeitsprünge, Zeitumstellung) und Mutationstests prüfen. Zählt der Planer nie zu viele Aktionen, wird nie doppelt gesendet, hält nie ein Limit nicht? Gefundene Fehler mit Test beheben.
**Abnahme:**
- [ ] Mindestens 30 neue Eigenschaftstests, alle grün
- [ ] Mutationsbericht: Zahl überlebender Mutanten sinkt, Rest begründet
**Abteilungen:** Qualität (Leitung code-review), Entwicklung

### 39. Fehlermeldung und Diagnose in der App (Entwicklung)
**Auftrag:** Unter Einstellungen ein Bereich „Probleme“: Protokoll in Klartext (nicht technisch), Knopf „Diagnose speichern“ (lokale Datei ohne Zugangsdaten und ohne Nachrichteninhalte), Hinweis, was Sascha tun kann. Nichts wird automatisch gesendet.
**Abnahme:**
- [ ] Diagnosedatei enthält keine Passwörter, Schlüssel oder Nachrichtentexte (Test)
- [ ] Protokoll zeigt Fehler mit verständlichem Satz und Zeit
**Abteilungen:** Entwicklung, Sicherheit & Datenschutz, Design, Qualität

### 40. Wiederherstellungsübung (Betrieb)
**Auftrag:** Automatisierter Test, der aus einer Sicherung eine frische Installation herstellt und die Daten vergleicht; Update-Rückfall (Schritt 23) im CI mit absichtlich kaputtem Update. Anleitung „Neuer Laptop“ im Handbuch Schritt für Schritt geprüft.
**Abnahme:**
- [x] CI-Test stellt Sicherung her, Zahlen und Inhalte identisch (src/backup/restore-drill.test.ts; Update-Rückfall-Test läuft jetzt auch im CI)
- [x] „Neuer Laptop“-Anleitung ohne Rückfrage durchführbar (Handbuch Abschnitt 14, Schritte entsprechen dem automatisierten Test)
**Abteilungen:** Betrieb (Leitung run), Qualität, Support

### 41. Rechtstexte an neue Funktionen anpassen (Recht, nur Entwurf)
**Auftrag:** Datenschutzerklärung, AVV und Lizenz-Entwurf (Schritt 11) an Notizen, Sperrlisten, Kontaktpflege, Löschfristen, zeitversetztes Senden, Konten und Team anpassen. Weiter nur Entwürfe, Anwaltsprüfung vermerkt, nichts veröffentlicht.
**Abnahme:**
- [ ] Jede neue Funktion mit Datenbezug ist in den Entwürfen genannt
- [ ] Entwürfe als Entwurf markiert
**Abteilungen:** Recht (Leitung adobe-document-review), Sicherheit & Datenschutz
**Stand 2.12. (Recht):** Entwürfe in `docs/recht/` auf Stand Runde 4 bis 6 gebracht (Datenschutzerklärung mit Funktionstabelle, AVV mit Anlagen, Löschkonzept, AGB, neu Beschäftigtendatenschutz, Funktionsmatrix im README). Alles Entwurf, Anwaltsprüfung vermerkt, nichts veröffentlicht.

### 42. Handbuch und Videos nachziehen (Support)
**Auftrag:** Handbuch, PDF und Erklärvideos auf den Stand nach Runde 4 bis 6 bringen (Befehlsleiste, Import-Assistent, Berichte, Sperrlisten, Kontaktpflege, zeitversetztes Senden). Erst nach Schritt 37, damit die Bilder stimmen.
**Abnahme:**
- [x] Jede neue Funktion hat einen Abschnitt, Screenshots aktuell
- [x] Videos zeigen den aktuellen Stand (sieben Videos)
**Abteilungen:** Support, Produkt (Texter), Design

# Runde 7 (2.12.2026, Produkt & Planung)

Rückblick Runde 6: 37 Gesamt-Design-Audit, 38 Tiefentests, 39 Diagnose, 40 Wiederherstellungsübung und 41 Rechtstexte sind abgenommen (Nachbesserungen #230, #231, Recht #229), 42 Handbuch und Videos läuft. #228 (Workflow-Änderung) wartet auf Saschas Klick und bleibt bei ihm. Priorität: Design und Fehlerfreiheit vor neuen Funktionen. Höchstens zwei bis drei Rollen gleichzeitig.

### 43. Push-Vorschau abschaltbar (Hinweis Recht)
**Auftrag:** In den Einstellungen ein Schalter „Namen und Text in Benachrichtigungen zeigen“. Aus (empfohlen für gemeinsam genutzte Geräte): Push sagt nur „Neue Antwort“ ohne Absendernamen und Nachrichtentext, auch auf dem Sperrbildschirm der Android-App. Je Nutzer einstellbar.
**Abnahme:**
- [ ] Schalter aus: kein Name und kein Text in Push, Test über die Push-Nutzlast
- [ ] Standard und Wirkung auf Handy und PC erklärt, Handbuch ergänzt
**Abteilungen:** Entwicklung, Sicherheit & Datenschutz, Design, Qualität

### 44. Arbeitszeiten über Mitternacht
**Auftrag:** Arbeitszeiten dürfen über Mitternacht reichen (zum Beispiel 22:00 bis 06:00), je Konto und je Wochentag. Planer, Limits pro Tag (welcher Tag zählt?), Aufwärmphase, zeitversetztes Senden, Inbox-Abruf und Zeitumstellung verhalten sich dabei richtig. Anzeige in Einstellungen, Warteschlange und Übersicht verständlich.
**Abnahme:**
- [ ] Zeitfenster über Mitternacht wird angenommen, gespeichert und angezeigt
- [ ] Tageslimit zählt nach einer festen, erklärten Regel, Tests inklusive Zeitumstellung
- [ ] Keine Aktion außerhalb des Fensters
**Abteilungen:** Entwicklung, Qualität (Eigenschaftstests), Design, Produkt

### 45. Abnahmelauf auf frischer Installation (Qualität, Betrieb)
**Auftrag:** Vor dem „fertig“ ein vollständiger Durchlauf auf einer frischen Installation (Installer, Erststart, LinkedIn-Simulation, Mail-Simulation): erste Kampagne, Import, Inbox, Antworten, Notizen, Vorlagen, Sperrliste, Berichte, Backup und Wiederherstellung, Update mit Rückfall, Team und zweites Konto. Hell und Dunkel, Handy und PC, mit Screenshots. Jede Abweichung wird behoben.
**Abnahme:**
- [ ] Checkliste mit allen Hauptwegen, jeder Punkt abgehakt oder behoben
- [ ] Bericht mit Fundzahlen und Screenshots
**Abteilungen:** Qualität (Leitung code-review), Betrieb (Leitung run), Entwicklung, Support

### 46. Bedienbarkeits-Prüfung (Produkt, Design)
**Auftrag:** Aufgaben-Durchgänge wie ein neuer Nutzer: „Kampagne anlegen und starten“, „Antwort beantworten“, „Kontakt sperren“, „Wochenbericht ansehen“, „Backup wiederherstellen“. Gezählt werden Klicks, Zögern und Fehlgriffe (Heuristik-Review mit impeccable, optional Test mit Sascha). Ergebnis: Liste der Stolpersteine, Umsetzung der wichtigsten.
**Abnahme:**
- [ ] Jede Aufgabe in höchstens fünf Schritten ohne Handbuch
- [ ] Stolpersteine behoben, Screenshots vorher/nachher
**Abteilungen:** Produkt, Design (Leitung impeccable + emil-design-eng), Support

### 47. Fehlertexte und Leerzustände in Klartext (Produkt, Entwicklung)
**Auftrag:** Alle Fehlermeldungen, Hinweise und Leerzustände in einfachem Deutsch mit nächstem Schritt („Was ist passiert? Was kann ich tun?“), kein Fachwort, kein Code. Sammlung im Repo (eine Datei), Prüfung mit stop-slop, Test, der neue unformatierte Fehlertexte erkennt.
**Abnahme:**
- [ ] Alle Meldungen folgen dem Muster, Textdatei vorhanden
- [ ] Test schlägt bei technischen Rohmeldungen an
**Abteilungen:** Produkt (Texter), Entwicklung, Qualität, Design

# Runde 8 (2.12.2026, Produkt & Planung)

Rückblick Runde 7: 43 Push-Vorschau (#235), 44 Arbeitszeiten über Mitternacht (#233, #236), 46 Bedienbarkeit (#237, #238), 47 Fehlertexte (#239, #240), 45 Abnahmelauf 87/87 (#241) und 42 Handbuch/Videos (#234) sind in main. Offen nur am echten Laptop: Windows-Installer, Starter-Neustart, Anleitung „Neuer Laptop“; dazu 31 Echtlauf Teil 2 (wartet auf Saschas Freigabe). Priorität: Design und Fehlerfreiheit. Runde 8 ist bewusst klein und festigt den Stand.

### 48. Laptop-Abnahme (Betrieb)
**Auftrag:** Am echten Laptop (Fernsteuerung nur nach Saschas einmaliger Zustimmung, einmal gebündelt gefragt): Windows-Installer auf frischem Benutzerprofil, Starter-Neustart nach Update, „Neuer Laptop“-Anleitung mit Wiederherstellung aus der Sicherung. Abweichungen beheben.
**Abnahme:**
- [ ] Installer läuft ohne Rückfrage durch, Starter öffnet das Programmfenster
- [ ] Wiederherstellung auf frischem Profil, Zahlen identisch
- [ ] Alle Funde dokumentiert und behoben
**Abteilungen:** Betrieb (Leitung run), Qualität, Support

### 49. Bild-Vergleichstests gegen Design-Rückschritte (Qualität, Design)
**Auftrag:** Bildvergleich (Playwright-Screenshots) der Hauptseiten in Hell und Dunkel, Handy und PC, als Test im CI: schon kleine unbeabsichtigte Layoutänderungen fallen auf. Referenzbilder liegen außerhalb des Hauptordners oder klein gehalten im Repo; Schwellen so gewählt, dass kein Dauerrauschen entsteht.
**Abnahme:**
- [ ] Mindestens 12 Seiten mal 4 Ansichten geprüft, CI stabil (kein Flackern über 20 Läufe)
- [ ] Anleitung, wie man Referenzbilder bewusst erneuert
**Abteilungen:** Qualität (Leitung code-review), Design, Betrieb

### 50. Bewegung und Interaktion prüfen (Design)
**Auftrag:** Alle Animationen und Übergänge der App mit den Skills review-animations und improve-animations prüfen: Dauer, Beschleunigungskurve, Ruckeln bei langen Listen, reduzierte Bewegung, Touch-Rückmeldung. Weniger ist mehr, nichts darf bremsen.
**Abnahme:**
- [ ] Liste aller Animationen mit Urteil (behalten, ändern, entfernen)
- [ ] Reduzierte Bewegung wird überall beachtet, Test dazu
**Abteilungen:** Design (Leitung impeccable + emil-design-eng), Entwicklung, Qualität

### 51. Chaos-Tests (Qualität)
**Auftrag:** Fehler provozieren: Netz fällt aus, Festplatte voll, Datenbank gesperrt, Dateien beschädigt, Uhr springt, Server wird mitten in einer Aktion beendet, Postfach antwortet nicht. Erwartung: nichts geht verloren, nichts wird doppelt gesendet, Fehler erscheinen in Klartext.
**Abnahme:**
- [ ] Mindestens 15 Chaos-Fälle automatisiert, alle grün oder behoben
- [ ] Jeder Fall nennt die erwartete Meldung für Sascha
**Abteilungen:** Qualität, Entwicklung, Betrieb

### 52. Abhängigkeiten und Sicherheit pflegen (Sicherheit, Betrieb)
**Auftrag:** Paket-Prüfung (npm audit, Lizenzen), Updates von Node-Paketen, Playwright und Android-App-Bausteinen in kleinen, getesteten Schritten; Automatik, die wöchentlich auf bekannte Lücken prüft und nur meldet.
**Abnahme:**
- [ ] Keine bekannten schweren Lücken, Lizenzliste liegt vor
- [ ] Wöchentliche Prüfung läuft und meldet in Klartext
**Abteilungen:** Sicherheit & Datenschutz (Leitung security-review), Betrieb, Entwicklung

### 53. Release 1.0 vorbereiten (Produkt)
**Auftrag:** Versionsnummer, Änderungsprotokoll in einfachem Deutsch (Was ist neu), Release-Notizen, Handbuch-Version. Nichts wird nach außen veröffentlicht, der Eigengebrauch ist die erste Freigabe. Veröffentlichung, Preise und Vertrieb bleiben Saschas Entscheidung.
**Abnahme:**
- [ ] Änderungsprotokoll vollständig, ohne Fachwörter
- [ ] Versionsanzeige in der App stimmt mit dem Protokoll überein
**Abteilungen:** Produkt, Support, Betrieb


## Runde 9 (Schritte 54 bis 58): aufräumen, Feinschliff, Dauerlauf

### 54. Offene Pull Requests aufräumen (Betrieb, Qualität)
**Auftrag:** Alle offenen älteren Pull Requests einzeln klären: fehlende Zuständigkeit setzen, Merge-Konflikte durch Zusammenführen von main lösen oder den PR schließen, wenn spätere Änderungen ihn überholt haben. Bei sauberen, grünen PRs, die trotzdem offen bleiben, die Ursache im Auto-Merge-Ablauf finden und dokumentieren (Zusammenhang mit der wartenden Workflow-Änderung #228 prüfen).
**Abnahme:**
- [ ] Keine veralteten PRs mehr offen, jeder geschlossene mit Begründung
- [ ] Ursache für nicht gemergte, saubere PRs benannt und behoben oder mit Plan versehen
**Abteilungen:** Betrieb (Leitung run), Qualität

### 55. Design mit frischen Augen (Design, Recherche)
**Auftrag:** Alle Hauptseiten auf Handy und PC neu betrachten (Screenshots), mit Vorbildern aus Mobbin vergleichen und die zehn auffälligsten Unruhen beheben: Abstände, Schriftgrößen, Farbflächen, Leerzustände, Bedienelemente, die Sascha nicht sofort versteht. Weniger Elemente, klarere Reihenfolge.
**Abnahme:**
- [ ] Vorher/Nachher-Bilder der zehn Änderungen im Vorher-Nachher-Ordner
- [ ] Bildvergleichstests (Schritt 49) bewusst erneuert, Leitung Design zufrieden
**Abteilungen:** Design (Leitung impeccable + emil-design-eng), Recherche, Entwicklung

### 56. Geschwindigkeit und Ladezeit (Qualität)
**Auftrag:** Ladezeit und Reaktionszeit der Hauptseiten messen (Handy über Tailscale, PC), große Dateien verkleinern, lange Listen (Mails, Kontakte) flüssig halten. Messwerte als Grenzwerte im Test festhalten.
**Abnahme:**
- [x] Messbericht vorher/nachher in docs/ladezeit.md, Hauptseiten unter 2 Sekunden bis bedienbar (bei 20.000 Kontakten)
- [x] Grenzwert-Test im CI (src/ladezeit.test.ts, läuft wo ein Browser da ist; Schnittstellen-Test in src/performance.test.ts immer)
**Abteilungen:** Qualität (Leitung code-review, Performance), Entwicklung

### 57. Code aufräumen (Entwicklung)
**Auftrag:** Doppelten, toten und zu langen Code mit den Skills simplify und code-review bereinigen, ohne Verhalten zu ändern. Kleine PRs, nach jedem Schritt laufen alle Tests.
**Abnahme:**
- [ ] Alle Tests unverändert grün, kein Verhalten geändert
- [ ] Liste der entfernten und zusammengeführten Teile
- [ ] Kurze CLAUDE.md im Repo (Projekt-Steckbrief, Regeln, wichtigste Pfade), damit neue Threads schneller starten
**Abteilungen:** Entwicklung (Leitung code-review + simplify), Qualität

### 58. Dauerlauf im Testmodus (Betrieb, Qualität)
**Auftrag:** Bot 72 Stunden im Testmodus (kein echtes Senden) durchlaufen lassen: Speicher, Datenbankgröße, Protokolle, Neustarts, Aufgaben pünktlich. Auffälligkeiten beheben.
**Abnahme:**
- [ ] Bericht ohne Absturz, Speicher stabil, nichts doppelt oder verloren
- [ ] Gefundene Fehler behoben oder als Aufgabe angelegt
**Abteilungen:** Betrieb (Leitung run), Qualität, Entwicklung

## Runde 10 (Schritte 59 bis 61): drei größere Pakete

### 59. Alltags-Durchgang und Design-Feinschliff (Design, Qualität)
**Auftrag:** Die zehn wichtigsten Alltagswege (Kampagne anlegen, Kontakte importieren, Nachricht senden, Antwort lesen, Mail beantworten, Vorlage nutzen, Kalender, Konto wechseln, Einstellungen, Wiederherstellung) auf Handy und PC mit Testdaten Schritt für Schritt durchgehen. Jeder Stolperstein (unklare Beschriftung, zu viele Klicks, kleine Tippflächen, Kontrast, Tastatur) wird behoben, Bildvergleichstests nur für geänderte Seiten erneuert.
**Abnahme:**
- [ ] Liste der Wege mit Klickzahl vorher/nachher und Vorher/Nachher-Bildern geänderter Seiten
- [ ] Barrierefreiheit (Kontrast, Fokus, Tippgröße) ohne Befund
**Abteilungen:** Design (Leitung impeccable + emil-design-eng), Qualität, Entwicklung

### 60. Fehlerfreiheit: Testlücken und Abschlussprüfung (Qualität, Sicherheit)
**Auftrag:** Abdeckung der kritischen Pfade messen (Sende-Planer, Tageslimits, Arbeitszeiten, Kontentrennung, Import, Sicherung) und fehlende Tests ergänzen; danach einmalige Gesamtprüfung Sicherheit und Datenschutz (security-review mit Repo-Checkout, DSGVO-Blick auf gespeicherte Daten). Funde werden direkt behoben.
**Abnahme:**
- [ ] Kritische Pfade mit Tests belegt, Lückenliste leer oder begründet
- [ ] Prüfbericht Sicherheit/Datenschutz ohne offene schwere Funde
**Abteilungen:** Qualität (Leitung code-review, Stufe low), Sicherheit & Datenschutz (Leitung security-review), Entwicklung

### 61. Release-Kandidat 1.0 (Produkt, Betrieb, Support)
**Auftrag:** Nach Auswertung des 72-Stunden-Laufs (Schritt 58): Versionsnummer, Änderungsprotokoll in einfachem Deutsch, Handbuch und Anleitung „Neuer Laptop“ auf Stand bringen, Sicherung und Wiederherstellung noch einmal prüfen. Nichts wird veröffentlicht; Freigabe nach außen bleibt Saschas Entscheidung.
**Abnahme:**
- [ ] Dauerlauf-Bericht ausgewertet, offene Punkte erledigt
- [ ] Änderungsprotokoll, Handbuch und Versionsanzeige stimmen überein
**Abteilungen:** Produkt, Betrieb (Leitung run), Support (Texte auf Haiku)
