# Design-Leitfaden: minimalistisch, modern, intuitiv

Stand: 01.12.2026. Ergebnis der Recherche für die Design-Abteilung. Ergänzt `DESIGN.md` (Tokens, Bausteine), ersetzt es nicht. Wo sich beide widersprechen, gilt dieser Leitfaden als Vorschlag, der in `DESIGN.md` übernommen werden muss.

**Grundlage und Grenzen:** Ist-Stand aus den Bildern (`ui-screens/`, `handy/neu-*`, `waalaxy-vergleich/`) und `DESIGN.md`. Vorbilder aus öffentlich lesbaren Quellen (Linear, Superhuman, Attio, Apple HIG, Carbon, Nielsen Norman Group). Mobbin war nicht nutzbar (Zugang erfordert einen Bezahlplan), Lemlist, Instantly, HubSpot, Pipedrive, Hey, Gmail und Apple Mail sind deshalb nur aus Produktkenntnis genannt und mit „(Kenntnis)“ markiert; vor dem Nachbauen ansehen. Zahlen mit Quelle sind belegt, die übrigen sind Richtwerte.

## 1. Grundprinzipien

1. **Eine Sache pro Bildschirm.** Jede Ansicht beantwortet eine Frage („Was ist neu?“, „Wie läuft Kampagne X?“). Alles andere wird eingeklappt oder verlinkt. *Warum:* Weniger Elemente bedeuten kürzere Suchzeit; Nielsen-Heuristik „Minimalistisches Design“.
2. **Der Inhalt ist die Oberfläche.** Daten (Namen, Nachrichten, Zahlen) tragen das Layout, nicht Rahmen, Karten und Farbflächen. Linien statt Kästen, Weißraum statt Trennern. *Warum:* Linear und Attio lassen Chrome zurücktreten (Linear-Redesign: weniger visuelles Rauschen, mehr Hierarchie).
3. **Ein Akzent, eine Hauptaktion.** Pro Bereich genau ein farbiger Knopf; alles andere neutral. Farbe bedeutet Handlung oder Zustand, nie Dekoration. *Warum:* Der Blick findet den nächsten Schritt ohne Lesen.
4. **Sofort reagieren.** Rückmeldung unter 100 ms (Klick, Hover, Auswahl), spätestens 1 s für alles andere; darüber Fortschritt zeigen. *Warum:* Nielsen (0,1 s / 1 s / 10 s), Superhuman („100-ms-Regel“, Ziel unter 50 ms).
5. **Direkt bearbeiten statt Formular.** Felder ändern sich an Ort und Stelle, speichern beim Verlassen, Esc bricht ab. *Warum:* Kein Speichern-Knopf, keine Seitenwechsel (Attio-Eigenschaftenliste).
6. **Standardwerte statt Fragen.** Vorlagen, sinnvolle Voreinstellungen, Vorschau vor dem Start. Erweiterte Optionen erst auf Wunsch. *Warum:* Wer starten kann, ohne zu entscheiden, startet.
7. **Jeder Zustand ist gestaltet.** Laden, leer, Fehler, pausiert, offline haben ein Bild und einen nächsten Schritt; nie Sackgassen. *Warum:* Carbon (Leerzustände ohne Sackgasse), `DESIGN.md` Do’s.
8. **Ehrlich und ruhig.** Limits, Fehler und Risiken zeigen, aber ohne Alarmfarben im Dauerzustand. Nur Abweichungen fallen auf. *Warum:* Wenn alles „OK“ meldet, ist OK Rauschen (siehe Übersicht, Abschnitt 4).
9. **Handy und PC sind dieselbe App.** Gleiche Farben, Begriffe, Reihenfolge; das Handy zeigt weniger, nicht anderes. *Warum:* Wer wechselt, soll nichts neu lernen.
10. **Tastatur und Daumen zuerst.** PC: Kürzel und Befehlsleiste (Strg/Cmd+K). Handy: Hauptaktionen im unteren Drittel, Ziele mindestens 44 pt. *Warum:* Superhuman (Kürzel mit sichtbaren Hinweisen), Apple HIG.

## 2. Muster

### Navigation

**PC.** Schmale, ruhige Seitenleiste (200 bis 232 px), flache Einträge ohne Karten, höchstens 6 bis 7 Einträge in 2 Gruppen. Aktiver Eintrag: leise Fläche, kein starker Kontrast. Zähler nur für Inbox. Befehlsleiste (Strg/Cmd+K) für „Gehe zu …“, „Neue Kampagne“, Kontaktsuche. Die Seitenleiste bleibt auch in Assistenten sichtbar, nur der Hauptbereich wird zum Fokus.
- Vorbilder: Linear (Seitenleiste bewusst gedimmt, Hierarchie über Dichte; [Redesign](https://linear.app/now/how-we-redesigned-the-linear-ui)), Attio (flache Einträge, Seitenleiste bleibt im Import-Assistenten; [Layoutmuster](https://nadesign.pages.dev/references/attio-layout-patterns/)), Superhuman ([Befehlsleiste](https://blog.superhuman.com/how-to-build-a-remarkable-command-palette/)).

**Handy.** Untere Tab-Leiste mit 3 bis 5 Zielen, immer Icon plus ein Wort, nie ausblenden oder deaktivieren, auch nicht bei leerem Bereich (dann erklären). Badge nur für Wichtiges (ungelesene Antworten). Aktionen gehören in eine Werkzeugleiste, nicht in die Tab-Leiste. Zweite Ebene: Detail schiebt von rechts herein, Blatt von unten nur für kurze Aufgaben.
- Vorbilder: [Apple HIG, Tab Bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars), Gmail Mobile (Kenntnis: Zähler am Posteingang, Suche oben).

### Listen und Tabellen

Ohne Kartenrahmen bis zum Rand, eine feste Zeilenhöhe (rund 36 bis 40 px am PC, 64 bis 72 px am Handy), Kopfzeile 12 px grau, nicht fett und nicht in Großbuchstaben. Checkbox erscheint erst beim Hover; Mehrfachauswahl blendet eine Aktionsleiste ein. Die Hauptspalte (Name) fällt auf, alle anderen sind ruhiger. Sortieren und Filtern als Chips über der Liste, nicht als Browser-Auswahlfelder. Zeilenaktionen erst beim Hover, Löschen nie als einzelner Dauer-Knopf pro Zeile. Gespeicherte Ansichten statt vieler Filter.
- Vorbilder: Attio (randlose Tabelle, Fußzeile mit Anzahl; [Muster](https://nadesign.pages.dev/references/attio-layout-patterns/), [Tabellenansichten](https://attio.com/help/reference/workspace/table-views)), Linear-Listen (Kenntnis: einzeilig, Status links, Tastatursteuerung).

### Detail-Seitenpanel

Klick auf eine Zeile öffnet rechts ein Panel (420 bis 520 px), die Liste bleibt sichtbar und wird nicht neu geladen; Pfeil hoch/runter wechselt den Datensatz, Esc schließt. Im Panel: Kopf mit Name und Hauptaktion, darunter flache Eigenschaftenliste (Symbol, Beschriftung in fester Spalte 120 bis 140 px, Wert editierbar) und ein Verlauf (Zeitleiste), Automatik-Ereignisse standardmäßig zusammengeklappt. Handy: das Panel ist eine Vollseite.
- Vorbilder: Attio ([Eigenschaftenliste](https://nadesign.pages.dev/references/attio-layout-patterns/), [Datensatzseite neu](https://attio.com/changelog/2026/record-page-redesign): Aktionen oben links, Automationen gefaltet), Linear (Kenntnis: Detailpanel mit Eigenschaften rechts).

### Formulare und Editor

Einspaltig, Beschriftung über dem Feld (6 px Abstand), 16 px zwischen Feldern, 24 px zwischen Gruppen; Pflichtfelder wenige, Rest optional. Prüfung beim Verlassen des Felds, Meldung unter dem Feld mit Lösung. Der Kampagnen-Editor: Schritte als **zugeklappte Zeilen** (Symbol, Titel, Kurzfassung), nur der aktive Schritt ist offen; Reihenfolge per Ziehgriff, Löschen und Verschieben im Menü „…“; Wartezeiten als schmale Verbinder zwischen den Schritten, nicht als eigene Karten; „Schritt hinzufügen“ als Plus an der Stelle, wo er eingefügt wird. Vorschau rechts fest (sticky), Platzhalter als Auswahl beim Tippen von `{{`. Entwurf wird automatisch gespeichert; „Starten“ ist die einzige Hauptaktion.
- Vorbilder: Waalaxy (Vorlagenauswahl vor leerem Editor, [Vergleichsbild](#5-quellen)), Lemlist/Instantly/Apollo (Kenntnis: Sequenz als vertikale Schrittliste mit Verzögerung dazwischen, [Apollo-Hilfe](https://knowledge.apollo.io/hc/en-us/articles/4409231193101-Create-a-Sequence)), Attio (Bearbeiten ohne Speichern-Knopf).

### Leerzustände

Eine Überschrift (positiv formuliert), ein Satz „was hier erscheint und warum es leer ist“, genau ein Hauptknopf, optional ein Textlink zur Hilfe. Linksbündig oder zentriert, aber konsistent. Bei leerer Tabelle Kopf und Fuß ausblenden. Illustration klein und optional. Nach Suche ohne Treffer: Filter zurücksetzen anbieten. Bei Erstbenutzung statt Leere Beispielinhalt oder eine 3-Schritt-Checkliste.
- Vorbilder: [Carbon, Empty States](https://carbondesignsystem.com/patterns/empty-states-pattern/) (belegt: ein Hauptknopf, keine Sackgassen, Struktur ausblenden), Linear (Kenntnis: knappe Texte).

### Fehler und Ladezustände

Laden: Platzhalter in Form der echten Zeilen (Skelett) ab 300 ms Verzögerung, nie Spinner im Inhalt; Aktionen erscheinen sofort („optimistisch“) und werden bei Fehler zurückgenommen mit Hinweis. Fehler: wo sie entstehen, in Klartext, mit Lösung und Knopf („Erneut versuchen“, „Verbindung prüfen“), ohne Codes. Nichtkritische Meldungen als Toast (4 s, mit Rückgängig), kritische als feste Leiste oben im Bereich. Offline und pausiert: dauerhafte, ruhige Statuszeile, kein Dialog.
- Vorbilder: Nielsen ([Antwortzeiten](https://www.nngroup.com/articles/response-times-3-important-limits/): Fortschritt ab 1 s, Prozent ab 10 s), Carbon (Fehlertexte: genau, respektvoll, mit Lösung), Superhuman ([Tempo als Produkt](https://blog.superhuman.com/superhuman-is-built-for-speed/)).

### Kennzahlen und Berichte

Wenige Zahlen (3 bis 4), groß, mit Vergleich zur Vorperiode und kleiner Verlaufslinie; Titel sagen die Aussage („Antwortquote 20 %, +4 Punkte“). Ein Diagramm pro Frage, Beschriftung direkt an der Linie, eine Farbe plus Grau, Achse bei 0 für Balken. Zeitraum als einzelner Wähler oben rechts. Listen wie „Letzte Aktionen“ zeigen nur Ausnahmen und Ergebnisse (Antwort, Fehler), nicht jede erledigte Handlung. Tagesquoten als eine Zeile je Limit (Zahl und dünner Balken), nur bei über 80 % in Warnfarbe.
- Vorbilder: HubSpot/Pipedrive-Berichte (Kenntnis: Zielzahl groß, Trichter), Attio-Metrikkarten ([Muster](https://nadesign.pages.dev/references/attio-layout-patterns/): nur diese sind Karten, alles andere flach).

### Inbox und Mail lesen

Zwei Ebenen: Liste (Name, erste Zeile, Zeit, Kanal-Symbol, Ungelesen-Punkt) und Leseansicht. PC: dreigeteilt, Liste links, Unterhaltung rechts, Kontaktkarte als einklappbare dritte Spalte. Handy: Liste, Tippen öffnet Vollseite. Ungelesen = fetter Name plus Punkt, nicht zusätzlich farbig hinterlegt. Schnell antworten: Antwortfeld unten fix, KI-Vorschlag als Chip darüber. Aktionen per Wischen (Handy) und Kürzel (PC: E erledigt, R antworten, J/K weiter). Gruppen als Reiter („Alle“, „Ungelesen“, je Kanal), Rest im Filterblatt. Absenderfoto oder Initialen rund; HTML-Mails ohne eigenes Styling im Lesebereich begrenzen (max. 680 px Breite, 15 bis 16 px).
- Vorbilder: Superhuman (Kürzel, Geteilte Inbox, [Befehlsleiste](https://blog.superhuman.com/how-to-build-a-remarkable-command-palette/)), Hey (Kenntnis: Absender erst freigeben, ruhige Liste), Apple Mail/Gmail Mobile (Kenntnis: Wischaktionen, Ungelesen-Punkt).

### Aktions-Knöpfe

Drei Stufen: Haupt (gefüllt, einmal pro Bereich), Neben (Umriss), leise (Text/Symbol). Gefährliches (Löschen) nie Haupt und nie neben einem Haupt-Knopf; stattdessen im Menü „…“ mit Rückgängig statt Bestätigungsdialog, wo es geht. Beschriftung mit Verb plus Objekt („Kampagne starten“, nicht „OK“). Höhe 32 px PC, 44 bis 48 px Handy. Hauptaktion am Handy unten oder als schwebender Knopf, nicht oben rechts. Deaktiviert nur mit erklärendem Hinweis; besser sichtbar lassen und beim Klick erklären.
- Vorbilder: Apple HIG (Ziele ab 44 pt, Toolbar statt Tab-Leiste für Aktionen), Linear (Kenntnis: wenige, leise Knöpfe, Rest per Befehlsleiste).

## 3. Richtwerte

**Typografie.** Eine Familie (Inter bleibt). Skala klein halten: 12 (Meta, Kopfzeilen), 13 (Sekundär), 14 (Standard am PC), 16 (Handy-Text, Eingaben), 20 (Seitentitel), 28 bis 32 (Kennzahl). Gewichte nur 400, 500, 600. Zeilenhöhe 1,5 für Fließtext, 1,3 für Titel. Zahlen tabellarisch. Kleiner als 12 px nur für Zähler. Titel mit leicht negativem Zeichenabstand (−0,01 em). Ausrichtung linksbündig, Zeilenlänge 60 bis 75 Zeichen. Linear nutzt für Überschriften eine Display-Variante von Inter ([Quelle](https://linear.app/now/how-we-redesigned-the-linear-ui)); optional.

**Farbe.** 90 Prozent Neutral (Hintergrund, Fläche, Linie, Text in 3 Stufen), 1 Akzent, 4 Statusfarben nur als weiche Fläche mit dunklem Text. Neutrale Grautöne leicht getönt, aber **eine** Tönung für PC und Handy. Kontrast Text/Grund mindestens 4,5:1, Kleintext in Grau nie unter 4,5:1 (WCAG AA). Dunkelmodus ist gleichwertig: Flächen heben sich in Stufen ab (Grund, Fläche, Menü), nicht über Schatten. Linear erzeugt Themen aus drei Eingaben (Grund, Akzent, Kontrast) im gleichmäßigen LCH-Raum; so bleibt das Farbsystem klein und konsistent.

**Abstände und Form.** 4-px-Raster, bevorzugt 4, 8, 12, 16, 24, 32, 48. Seitenrand 24 bis 32 px (Handy 16 px), Abstand zwischen Abschnitten 24 bis 32 px, in Gruppen 8 bis 12 px. Radien 6 px (Felder, Knöpfe), 10 px (Panels), 14 bis 20 px (Blätter am Handy). Linien 1 px, eine Linienfarbe. Schatten nur für schwebende Dinge (Menü, Dialog, Blatt), nicht für Karten.

**Dichte.** PC: Zeilen 36 bis 40 px, Handy 64 bis 72 px. Eine Dichte, keine Umschalter (Attio).

**Bewegung.** 100 bis 200 ms für Hover, Auswahl, Ein- und Ausklappen; 200 bis 300 ms für Panel und Blatt (Ease-out beim Erscheinen, Ease-in beim Verschwinden); nie über 400 ms. Nur Zustandswechsel animieren, nichts, was auf Laden wartet. `prefers-reduced-motion` respektieren. Rückmeldung (Toast) 4 s mit „Rückgängig“ 8 s.

## 4. Was am heutigen Design anders sein sollte (Top 10)

Basis: Bilder `dash.jpg`, `neu-kontakte.jpg`, `contacts.jpg`, `detail.jpg`, `editor.jpg`, `neu-1-inbox.png`, `neu-3-kampagnen.png`, `neu-2-chat.png`, `neu-4-termine.png`, Waalaxy-Vergleich.

1. **Handy und PC haben verschiedene Farben.** PC Petrol, Handy Indigo mit blauviolettem Grund. Eine Palette in `DESIGN.md` festlegen und in `m.css` übernehmen. *Aufwand klein, Wirkung groß.*
2. **Übersicht zeigt zu viel gleichwertig.** Banner, 4 Kennzahlen, 2 Tabellen, 4 Quotenbalken, Statusliste: alles gleich laut. Ersetzen durch: oben ein Satz „Was jetzt zu tun ist“ (z. B. 3 neue Antworten, 1 Fehler), darunter 3 Kennzahlen, dann Kampagnen. Quoten zusammenfassen („Heute 17 von 89 Aktionen“), Details im Aufklappbereich.
3. **„Letzte Aktionen“ besteht aus „OK erledigt“.** Standardmäßig nur Antworten, Fehler und Statuswechsel zeigen; „Alle Aktionen“ als eigene Ansicht.
4. **Beschriftete „bald“-Module in der Seitenleiste.** E-Mail, Lead-Finder, KI-Assistent, Integrationen sind ausgegraut und wirken kaputt. Nicht fertige Module verstecken oder in einen „Mehr“-Bereich; Leiste von 9 auf 5 bis 6 Einträge.
5. **Tabellen sind laut.** Unterstrichene grüne und blaue Links in jeder Zeile (Kampagne, LinkedIn), Kanal-Pillen, Papierkorb in jeder Zeile, Großbuchstaben im Kopf. Ersetzen: Links nur beim Hover unterstrichen, Kanal als kleines Symbol, Löschen ins Zeilenmenü oder Mehrfachauswahl, Kopf in 12 px normal.
6. **Kein Detail-Panel in Kontakten.** Zeile führt heute weg oder nirgendwohin. Seitenpanel nach Abschnitt 2 einführen (Eigenschaften, Verlauf, Nachrichten, Kampagnen).
7. **Editor: alle Schritte offen und gleich groß.** Sieben große Karten, je drei Symbole zum Verschieben/Löschen, Sequenz ist nicht überschaubar. Zugeklappte Zeilen, Ziehgriff, Warten als Verbinder, Entwurf automatisch speichern.
8. **Rohe Browser-Elemente.** Native Auswahlfelder in Kontakten (Kanal, Kontakte), aufklappbares Dreieck „Kontakt“ im Chat, große Textfelder mit Ziehgriff. Durch eigene Filter-Chips, Menüs und automatisch wachsende Felder ersetzen.
9. **Handy-Sackgassen „geht am PC“.** Kampagnen und Termine enden mit einem Hinweistext statt Funktion. Mindestens Kontakt hinzufügen, Termin eintragen und Kampagne ansehen mit Verlauf anbieten; Hinweis nur dort, wo wirklich nötig, als Zeile mit Link „Auf PC öffnen“ (z. B. per Mail an sich).
10. **Handy-Feinschliff.** Filterchips werden abgeschnitten („info@“) und zeigen keinen Verlauf; Zeilen mit Name, Zeit und Punkt in vier Gewichten; Antwortfeld hat keinen KI-Vorschlag im Blickfeld; Zeitangaben nur „gerade eben“. Verbesserungen: Chips mit Fade und Scrollhinweis, Zeit konkret (14:05, Gestern), Vorschlag als Chip über dem Feld, Hauptknopf im Daumenbereich.

Zusätzlich beobachtet, kleiner: Das blaue Info-Banner der Übersicht ist ein Dauerhinweis, besser als Aufgabe in der Checkliste; Kampagnen-Detail: Hinweis-Spalte bricht auf 3 Zeilen um (Spalte verbreitern, „Antwort auf LinkedIn erhalten“ kürzen); Fortschritt als 7-Strich-Anzeige ist gut, aber ohne Legende.

## 5. Quellen

Direkt gelesen (Inhalt belegt):
- Linear, „How we redesigned the Linear UI“: https://linear.app/now/how-we-redesigned-the-linear-ui (Inter Display, LCH-Farbraum, drei Themeneingaben, weniger visuelles Rauschen)
- Superhuman, „Why Superhuman Mail is built for speed“: https://blog.superhuman.com/superhuman-is-built-for-speed/ (100-ms-Regel, Vorladen, Kürzel mit Hinweisen)
- Superhuman, „How to build a remarkable command palette“: https://blog.superhuman.com/how-to-build-a-remarkable-command-palette/ (nur Titel geprüft)
- Attio-Layoutmuster (Dritt-Analyse): https://nadesign.pages.dev/references/attio-layout-patterns/ (Tabelle, Eigenschaftenliste, 36 px Zeile, 8-px-Raster; sekundäre Quelle, Werte teils abgeleitet)
- Attio, Datensatzseite neu: https://attio.com/changelog/2026/record-page-redesign
- Attio, Tabellenansichten: https://attio.com/help/reference/workspace/table-views
- Apple HIG, Tab Bars: https://developer.apple.com/design/human-interface-guidelines/tab-bars
- Carbon Design System, Empty States: https://carbondesignsystem.com/patterns/empty-states-pattern/
- Nielsen Norman Group, Antwortzeiten: https://www.nngroup.com/articles/response-times-3-important-limits/
- Apollo, Sequenz anlegen: https://knowledge.apollo.io/hc/en-us/articles/4409231193101-Create-a-Sequence (nur in Trefferliste, Inhalt nicht geprüft)

Nur aus Kenntnis (vor Übernahme ansehen): Lemlist, Instantly, HubSpot, Pipedrive, Hey, Gmail Mobile, Apple Mail, Linear-Listen. Mobbin-Suche wegen fehlendem Bezahlplan nicht möglich; wenn Zugang vorhanden: Suchen „CRM contacts table side panel“, „email inbox swipe actions“, „campaign sequence editor“, „empty state“.

Interne Bilder (nur angesehen, nicht im Repo): `/mnt/project-files/ui-screens/` (dash, contacts, detail, editor, neu-kontakte, neu-einstellungen), `/mnt/project-files/handy/neu-*.png`, `/mnt/project-files/waalaxy-vergleich/` (1 bis 6).
