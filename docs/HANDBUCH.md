# Handbuch Outreach-Bot

Dieses Handbuch erklärt in einfachen Worten, was der Bot kann und wie du ihn bedienst. Du musst nichts programmieren. Die ausführlichen Einzelanleitungen stehen am Ende jedes Kapitels, falls du mehr wissen willst. Zu den wichtigsten Wegen gibt es kurze **Erklärvideos** (Kapitel 16).

**Stand:** 1. Dezember 2026. Manche Funktionen sind gebaut, aber noch nicht an deinem echten LinkedIn-Konto erprobt. Wo das so ist, steht es dabei. Die Bilder zeigen erfundene Beispieldaten.

## Inhalt

1. [Was der Bot macht](#1-was-der-bot-macht)
2. [Installation und Windows-Programm](#2-installation-und-windows-programm)
3. [Updates](#3-updates)
4. [Die Übersicht](#4-die-übersicht)
5. [Kontakte holen](#5-kontakte-holen)
6. [Kampagnen](#6-kampagnen)
7. [Kontoschutz](#7-kontoschutz)
8. [Inbox und E-Mail](#8-inbox-und-e-mail)
9. [Kalender](#9-kalender)
10. [Berichte](#10-berichte)
11. [KI-Assistent](#11-ki-assistent)
12. [Team und mehrere Konten](#12-team-und-mehrere-konten)
13. [Handy-App](#13-handy-app)
14. [Datensicherung](#14-datensicherung)
15. [Wenn etwas nicht klappt](#15-wenn-etwas-nicht-klappt)
16. [Erklärvideos](#16-erklärvideos)

---

## 1. Was der Bot macht

Der Bot schreibt für dich Menschen auf LinkedIn und per E-Mail an, in Ruhe und in kleinen Mengen. Er besucht Profile, schickt Einladungen und Nachrichten, wartet auf Antworten und hört auf, sobald jemand antwortet. Alle Antworten landen an einer Stelle, der Inbox.

Er läuft auf deinem Windows-PC (bei dir: auf dem Laptop, der immer an ist). Das Handy ist die Fernbedienung.

**Wichtig:** LinkedIn erlaubt Automatisierung nach seinen Nutzungsbedingungen nicht. Das Konto kann deshalb eingeschränkt oder gesperrt werden. Der Bot arbeitet darum bewusst langsam und mit Schutzfunktionen (Kapitel 7), aber ein Restrisiko bleibt. Mehr dazu in `docs/recht/linkedin-risiken.md`.

## 2. Installation und Windows-Programm

**Installieren:**

1. Auf der Release-Seite die Datei `OutreachBot-Setup-<Version>.exe` herunterladen: https://github.com/minghatsu/outreach-bot/releases/latest
2. Doppelklick. Zeigt Windows „Der Computer wurde durch Windows geschützt“, auf **Weitere Informationen** und dann **Trotzdem ausführen** klicken.
3. Die Häkchen für Desktop-Symbol und Autostart lassen. **Installieren**, **Fertigstellen**.

Administratorrechte brauchst du nicht. Google Chrome muss installiert sein, denn darüber steuert der Bot LinkedIn.

**Bedienen:**

- Der Bot hat ein **eigenes Programmfenster** ohne Adressleiste. Du öffnest es per Doppelklick auf das Desktop-Symbol oder auf das Symbol unten rechts neben der Uhr.
- **Das Fenster zu schließen beendet den Bot nicht.** Kampagnen laufen weiter. Ganz beenden: Rechtsklick auf das Symbol neben der Uhr, **Beenden**.
- Rechtsklick auf das Symbol zeigt außerdem **Protokoll anzeigen** (was der Bot zuletzt getan hat), **Datenordner öffnen**, **Neu starten** und **Nach Updates suchen**.
- Stürzt der Bot ab, startet er von selbst neu.

**Beim ersten Start:**

1. In der Oberfläche **Einstellungen**, Karte **Verbindungen**: „LinkedIn-Browser öffnen und anmelden“. Im Chrome-Fenster bei LinkedIn anmelden. Dein LinkedIn-Name kommt ins Feld darunter.
2. Die **Aufwärmphase** starten (Kapitel 7).
3. Unter **Einstellungen → Zugänge** trägst du E-Mail-Postfächer und Schlüssel ein.

**Damit der Bot arbeiten kann:** Der Rechner muss an sein und darf nicht schlafen. Windows-Einstellungen, System, Bildschirm und Energie, „Ruhezustand“ bei Netzbetrieb auf **Nie**. Der Bildschirm darf ausgehen. Das LinkedIn-Fenster darfst du verkleinern, aber nicht schließen.

**Wo liegen meine Daten?** Getrennt vom Programm in `%LOCALAPPDATA%\OutreachBot` (in die Adresszeile des Explorers eingeben). Updates und Deinstallation lassen diesen Ordner in Ruhe.

**Deinstallieren:** Windows-Einstellungen, Apps, Installierte Apps, Outreach-Bot.

Ausführlich: [INSTALLATION.md](INSTALLATION.md)

## 3. Updates

Der Bot aktualisiert sich selbst. Zwei Minuten nach dem Start und dann alle sechs Stunden sucht er eine neue Version, lädt sie, prüft sie und installiert sie im Hintergrund. Eine gerade laufende Aktion wird vorher fertig. Dann startet er neu, das dauert etwa eine Minute. Deine Daten bleiben erhalten.

- Nach dem Update zeigt das Fenster einmal, was neu ist.
- Die Versionsnummer steht unten links in der Seitenleiste.
- Sofort suchen: Rechtsklick auf das Symbol neben der Uhr, **Nach Updates suchen**.
- Die Handy-App bekommt ihre Neuerungen mit. Die Android-App holt ihre Updates beim Öffnen selbst (Kapitel 13).

## 4. Die Übersicht

Die erste Seite zeigt, was gerade passiert:

- **Planer-Status:** läuft, pausiert oder wartet. Steht der Bot still, steht der **Grund in Klartext** dabei (zum Beispiel „Außerhalb der Arbeitszeit“ oder „Annahmequote zu niedrig“).
- Kennzahlen: Annahmequote, Antwortquote, heutige Aktionen im Vergleich zum Tageslimit.
- Deine Kampagnen mit Stand, die letzten Aktionen und ein Diagramm über die Tage.

**So bedienst du das neue Design:**

- **Seitenleiste links:** Übersicht, Kontakte, Kampagnen (mit Warteschlange und Berichten), Inbox, Kalender, Werkzeuge, Team und Konten, Einstellungen. Mit **Leiste einklappen** unten wird sie schmal.
- **Befehle (Strg+K):** Drücke Strg und K, tippe ein Stichwort und bestätige mit Enter. So springst du ohne Maus zu jeder Seite. Esc schließt.
- **Dunkles Design:** Der Schalter unten links wechselt zwischen hell und dunkel.
- **Volle Breite:** Listen und Editoren nutzen den ganzen Bildschirm. Am Handy ersetzt eine eigene Oberfläche die PC-Ansicht (Kapitel 13).
- **Barrierefrei:** Alles lässt sich mit der Tastatur bedienen. Ganz oben gibt es einen Sprunglink zum Inhalt.

![Die Übersicht](bilder/uebersicht.png)

Die Seite **Warteschlange** zeigt, was als Nächstes geplant ist, geordnet nach Kanal, Kampagne und Art der Aktion.

## 5. Kontakte holen

Unter **Kontakte** siehst du alle Personen. Du suchst, filterst nach Kanal, Kampagne, Tags oder Quelle und wählst mehrere aus, um sie einer Kampagne zuzuweisen oder zu löschen.

**Wege, Kontakte in den Bot zu bekommen:**

| Weg | So geht es |
|---|---|
| **CSV-Datei** | Kontakte, **Importieren**, Datei wählen. Du siehst eine Vorschau, bevor etwas gespeichert wird. |
| **Waalaxy-Export** | Funktioniert wie eine CSV-Datei. Der Bot erkennt die Spalten selbst. |
| **Chrome-Erweiterung** | Die wichtigste Quelle, siehe unten. |
| **Lead-Finder** | Findet zu Name und Firma die E-Mail-Adresse (Anbieter Dropcontact oder Hunter, Schlüssel unter Einstellungen → Zugänge). |

**Dubletten:** Wer schon im Bot ist, wird ergänzt statt doppelt angelegt. Zwei Einträge der gleichen Person kannst du zusammenführen.

**Notizen:** Ein Klick auf einen Kontakt öffnet das Seitenpanel. Im Reiter **Notizen** schreibst du auf, was du über die Person weißt. Jede Notiz bekommt einen Zeitstempel, du kannst sie bearbeiten und löschen. Die Notizen stehen auch im **Verlauf** des Kontakts, in der Inbox rechts neben der Unterhaltung und am Handy in der Unterhaltung (Zeile „Notizen“). Die Suche in der Kontaktliste und in der Inbox findet auch Wörter aus Notizen. Notizen gehören zum gewählten LinkedIn-Konto; Leser im Team sehen sie, ändern aber nichts.

### Die Chrome-Erweiterung

Auf LinkedIn zeigt sie ein kleines Fenster mit dem Bot. Sie **liest nur**, was auf dem Bildschirm steht, und klickt oder sendet nichts.

Einmalig einrichten: In Chrome `chrome://extensions` öffnen, **Entwicklermodus** einschalten, **Entpackte Erweiterung laden**, den Ordner `data\chrome-extension` im Datenordner wählen. Danach hält sie sich selbst aktuell.

Was sie übernehmen kann:

- **Profil:** „In den Bot übernehmen“, auf Wunsch gleich mit Kampagne und Tags. Ist die Person schon im Bot, siehst du Karte und Stand.
- **Suchergebnisse und Listen:** Häkchen setzen, unten Kampagne und Tags wählen, übernehmen.
- **Weitere Quellen:** Reaktionen auf einen Beitrag, Kommentare, Teilnehmer eines Events, Mitglieder einer Gruppe, Mitarbeiter einer Firma, deine eigenen Kontakte und der **Sales Navigator** (Suche und Listen). Die Erweiterung erkennt die Quelle selbst und kann den Tag „Quelle: …“ setzen. Ohne Häkchen liest sie die gewünschte Anzahl und blättert dabei langsam.
- **Nachrichten:** In einer offenen LinkedIn-Unterhaltung siehst du die Karte aus dem Bot.

**Schutz:** Beim selbstständigen Blättern gilt ein Tageslimit von 30 Seiten (etwa 300 Profile). Danach geht es am nächsten Tag weiter, oder du setzt Häkchen von Hand.

**Noch nicht erprobt:** Die Quellen und der Sales Navigator sind mit nachgebauten Seiten getestet, aber noch nicht an echtem LinkedIn.

Ausführlich: [ERWEITERUNG.md](ERWEITERUNG.md)

## 6. Kampagnen

Eine Kampagne ist eine Folge von Schritten, die für jede Person nacheinander ablaufen.

**Eine neue Kampagne anlegen:** Kampagnen, **Neue Kampagne**. Du startest mit einer Vorlage (nur LinkedIn, Einladung, mehrere Nachrichten, E-Mail, „Mit Bedingung“) oder von null. Eine bestehende Kampagne kannst du duplizieren.

**Die Schritte:**

| Schritt | Was passiert |
|---|---|
| Besuch | Der Bot schaut das Profil an. |
| Einladung | Kontaktanfrage, mit oder ohne Notiz. |
| Nachricht | LinkedIn-Nachricht an angenommene Kontakte. |
| E-Mail | Mail aus einem deiner Postfächer. |
| Folgen | Profil folgen. |
| Beitrag liken | Einen aktuellen Beitrag liken. |
| Fähigkeit bestätigen | Eine Fähigkeit im Profil bestätigen. |
| Warten | Pause von einigen Tagen, oder bis die Einladung angenommen ist. |
| Bedingung | Wenn … dann, siehe unten. |

Jede Aktion hat ihr **eigenes Tageslimit** (Einstellungen, Limits). Jede Aktion läuft je Person nur einmal.

**Platzhalter** in Texten, zum Beispiel Vorname und Firma, setzt der Bot pro Person ein. Die Vorschau zeigt das Ergebnis.

**Bedingungen („Wenn … dann“):** Du wählst eine Frage: Wurde die Einladung angenommen? Gibt es eine E-Mail-Adresse? Gibt es ein LinkedIn-Profil? Für „Trifft zu“ und „Sonst“ bestimmst du je, was folgt: nächster Schritt, Sequenz beenden oder ein späterer Schritt. Zurückspringen geht nicht.

**A/B-Test:** In einem Schritt mit Text auf **Zweite Fassung für A/B-Test** klicken und die zweite Fassung schreiben. Der Bot verteilt die Personen gleichmäßig. Unter **Auswertung** der Kampagne steht die Quote je Fassung. Einen **Gewinner** nennt der Bot, sobald jede Fassung mindestens 20 Personen hat. Am Handy steht der Stand in der Kampagnenzeile.

**Starten und stoppen:** In der Kampagne mit dem Schalter. Am Handy ebenso. Für alle Kampagnen zugleich gibt es **Pausieren** beim Planer.

**Wer antwortet, wird überall gestoppt.** Der Bot schreibt niemanden zweimal an, auch nicht aus zwei Kampagnen.

**Sequenzen bauen** geht am PC. Das Handy zeigt Stand und Gewinner und startet oder stoppt Kampagnen.

**Noch nicht erprobt:** Folgen, Liken und Fähigkeit bestätigen sind noch nicht gegen echtes LinkedIn geprüft.

Ausführlich: [anleitung-sequenzen.md](anleitung-sequenzen.md)

![Kampagnenliste](bilder/kampagnen.png)

## 7. Kontoschutz

Der Bot soll dein LinkedIn-Konto schonen. Dafür gibt es mehrere Sicherungen, die du unter **Einstellungen** einstellst.

- **Limits:** Obergrenzen pro Tag und Aktion, mit Risikoeinschätzung daneben. Niedrig anfangen.
- **Arbeitstage und Arbeitszeiten:** Der Bot arbeitet nur dann, mit zufälligen Pausen dazwischen.
- **Aufwärmphase:** Ein neues oder lange ruhendes Konto fängt mit wenigen Aktionen an. Die Limits steigen Tag für Tag.
- **Annahmequote:** Nehmen weniger als **25 %** deiner Einladungen an (gerechnet ab 20 ausgewerteten Einladungen), bremst der Bot die Einladungen selbst und sagt auf der Übersicht warum.
- **Alte Einladungen zurückziehen:** Unbeantwortete Einladungen zieht der Bot nach **14 Tagen** zurück, höchstens 5 pro Tag. Er hält die Zahl offener Einladungen unter **450** (LinkedIn erlaubt etwa 500).
- **Notizen zählen:** Mit Gratis-Konto sind nur wenige Notizen im Monat erlaubt. Ist das Limit erreicht, schickt der Bot die Einladung ohne Notiz.
- **Sicherheitsstopp:** Zeigt LinkedIn eine Warnung oder ein Captcha, hält der Bot an und meldet sich. Danach machst du selbst weiter, er startet nicht von allein.
- **Stillstands-Wächter:** Steht der Planer, steht der Grund in Klartext auf der Übersicht.

Die Werte stehen in der Karte **Kontoschutz** (Einstellungen, Reiter „Kontoschutz“). Die Voreinstellungen sind vorsichtig gewählt. Erhöhe sie nur mit gutem Grund.

## 8. Inbox und E-Mail

**Inbox:** Alle Unterhaltungen aus LinkedIn und aus deinen Postfächern an einer Stelle, mit Verlauf und Antwortfeld. Oben wählst du den Reiter **LinkedIn** oder **E-Mail**; eine Zahl zeigt Ungelesenes. Der Bot holt LinkedIn-Nachrichten in großen Abständen und nur zur Arbeitszeit, damit es unauffällig bleibt. E-Mails holt er rund um die Uhr.

- Wer geantwortet hat, wird in allen Kampagnen gestoppt.
- **Vorlagen:** Eigene Texte, die du öfter brauchst, speicherst du in der Bibliothek. Im Antwortfeld der Inbox (Symbol „Vorlage“ am PC, Knopf „Vorlage“ am Handy) wählst du eine aus; Platzhalter wie `{{Vorname}}` und `{{Firma}}` füllt der Bot mit den Angaben der Person. Im Kampagnen-Editor gibt es in jedem Nachrichten-, Einladungs- und Mail-Schritt „Vorlage einfügen“ und „Als Vorlage speichern“; dort bleiben die Platzhalter stehen und werden erst beim Senden gefüllt. Im Fenster legst du Vorlagen an, benennst sie um (Stift-Symbol) und löschst sie. Vorlagen gehören zum gewählten LinkedIn-Konto; Leser im Team können sie nutzen, aber nicht ändern. Das Mailprogramm („Signatur & Vorlagen“) nutzt dieselbe Bibliothek; frühere Mailvorlagen wurden einmalig übernommen (zu lange Texte gekürzt).
- **Notizen und Kontaktkarte:** Rechts neben der Unterhaltung stehen Infos, Verlauf und deine Notizen zur Person.
- **KI-Antwort:** Der Knopf **KI-Antwort** schreibt einen Vorschlag. Strg+Enter sendet, Umschalt+Strg+Enter erstellt den Vorschlag.
- Am Handy: nach **rechts wischen** antwortet (LinkedIn oder Mail), nach **links wischen** markiert als erledigt (mit „Rückgängig“).

**Emoji-Reaktionen (nur LinkedIn):** Wie bei LinkedIn selbst kannst du auf eine Nachricht mit einem Emoji reagieren. Am PC fährst du mit der Maus über die Nachricht und klickst den Smiley-Knopf daneben, dann wählst du 👍 ❤️ 😂 👏 😮 oder 😢. Am Handy hältst du die Nachricht etwa eine halbe Sekunde gedrückt. Die Reaktion erscheint als kleines Emoji unter der Nachricht und wird im Hintergrund bei LinkedIn gesetzt (sie zählt zum Tageslimit „Reaktionen“). Ein Klick auf dein eigenes Emoji nimmt sie zurück. Reaktionen deines Gegenübers siehst du ebenfalls.

**Tastenkürzel in der Inbox (PC):** **J** springt zur nächsten Unterhaltung, **K** zur vorigen, **E** archiviert die Unterhaltung. Die Kürzel gelten nur, wenn du nicht gerade in ein Feld schreibst. Unten in der Liste erinnert eine kleine Zeile daran.

![Mails nach Jahr und Monat](bilder/mail-jahr-monat.png)

![Inbox mit Unterhaltung](bilder/inbox.png)

**E-Mail-Programm:** Die Seite **E-Mail** ist ein vollwertiges Mailprogramm mit deinen Postfächern: Ordner, Lesen, Schreiben in einem eigenen Fenster, Signaturen, Vorlagen, geplantes Senden und Serienmail mit Abstand zwischen den Mails. Die Mailliste ist **nach Jahr und Monat gruppiert**, das Neueste oben. Ein Klick auf Jahr oder Monat klappt auf und zu; der aktuelle Monat ist zunächst offen, und der Bot merkt sich, was du aufgeklappt hast. Neben jeder Gruppe stehen die Zahl der Mails und, falls vorhanden, ein Punkt mit der Zahl der ungelesenen. Nach dem Senden hast du 10 Sekunden zum **Rückgängig**. Links in Mails öffnen im Standard-Browser.

**Postfach einrichten:** Einstellungen, Zugänge, **E-Mail-Postfächer**. Es gibt Vorlagen für IONOS, GMX, WEB.DE, Outlook, Yahoo, iCloud, Strato, Gmail und einen eigenen Server. Gespeichert wird erst, wenn der Test erfolgreich war.

- **GMX und WEB.DE** verlangen ein **App-Passwort** (im Postfach unter Login und Sicherheit). Das normale Passwort wird abgelehnt.
- **IONOS:** Passwort des Postfachs, nicht des Kundenkontos.

**Schutz für Mails:** Der Bot erkennt unzustellbare Adressen (Bounce) und setzt sie auf eine Sperrliste. Jede Mail hat einen Abmelde-Link. Wer sich abmeldet, bekommt nichts mehr.

## 9. Kalender

Der Kalender sammelt Termine. Schreibt jemand in LinkedIn, per Mail oder über das Anfrageformular der Homepage etwas wie „Gern, passt Donnerstag um 15 Uhr?“, erkennt der Bot den Terminwunsch und **trägt ihn von selbst ein**. Du kannst jeden Eintrag prüfen, ändern oder löschen. Ein Videolink wird automatisch angelegt oder dein fester Link benutzt. Termine zählen im Wochenbericht mit.

## 10. Berichte

Jeden **Montag ab 8 Uhr** erstellt der Bot von selbst den Bericht der letzten Woche: Antworten, Annahmequote, Termine und Fehler, jeweils mit Vergleich zur Vorwoche. Er kommt als Meldung aufs Handy und in die Windows-Meldungen. War der Rechner aus, kommt er beim nächsten Start (höchstens 3 Tage danach).

- **Wo:** PC unter Kampagnen, Berichte. Handy im Reiter Kampagnen, oben.
- **Kampagnenvergleich:** alle Kampagnen nebeneinander für 7, 30 oder 90 Tage. Die beste Antwortquote ist markiert (ab 5 Angeschriebenen).
- **Kontingent:** Zeigt, wie viel je Aktion heute und diese Woche verbraucht ist.
- Alte Berichte bleiben unverändert gespeichert. Die Meldung lässt sich auf der Berichte-Seite abschalten.

Ausführlich: [BERICHTE.md](BERICHTE.md)

## 11. KI-Assistent

Der Assistent schlägt Texte vor: Einladungen, Nachrichten, Antworten auf eingehende Nachrichten. Er nutzt ein kleines, günstiges Modell und kurze Texte. **Du entscheidest**, ob ein Vorschlag verwendet wird, er sendet nie von allein.

**Einrichten:** Einen Zugangsschlüssel von Anthropic erzeugen und unter **Einstellungen → Zugänge** eintragen. Ohne Schlüssel meldet die Seite „Für den KI-Assistenten fehlt der Zugang“. Die Nutzung kostet wenige Cent pro Text und wird bei Anthropic abgerechnet.

## 12. Team und mehrere Konten

**Mehrere LinkedIn-Konten:** Jedes Konto hat sein eigenes Browserfenster, seine eigene Anmeldung, eigene Limits, Arbeitszeiten, Kontoschutz und Pause. Der Planer arbeitet die Konten nacheinander ab, nie zwei zugleich. Ein Captcha bei einem Konto hält die anderen nicht an.

1. **Team und Konten** öffnen (am Handy: Menü oben rechts).
2. **LinkedIn-Konto anlegen**, dann **Bei LinkedIn anmelden**.
3. Oben rechts das Konto wählen. Alles darunter gehört zu diesem Konto.

Dein bisheriges Konto heißt **Hauptkonto**. Daran ändert sich nichts.

**Team:** Mitglieder legst du mit Name, Passwort (mindestens 10 Zeichen) und Rolle an. Sie melden sich mit Name und Passwort an.

| Rolle | Darf |
|---|---|
| Inhaber (du) | alles |
| Verwalter | alle Konten und Seiten, aber keine Schlüssel, keine Datensicherung, kein Team |
| Mitarbeiter | nur zugewiesene Konten: Kontakte, Kampagnen, Warteschlange, Pause |
| Leser | wie Mitarbeiter, aber nur ansehen |

Ändert sich Rolle oder Passwort, oder sperrst du jemanden, werden dessen Geräte sofort abgemeldet.

**Gut zu wissen:** Eine Person gehört immer zu nur einem Konto, damit nie zwei Konten dieselbe Person anschreiben. Inbox, Kalender und Berichte zeigen immer nur das gewählte Konto (nur für Inhaber und Verwalter sichtbar); die Mail-Postfächer bleiben gemeinsam, eine Mail kommt in das Konto des passenden Kontakts, sonst ins Hauptkonto.

Ausführlich: `docs/KONTEN-TEAM.md`

## 13. Handy-App

Das Handy ist die Fernbedienung für den Bot auf dem Laptop. Die Verbindung läuft über **Tailscale**, ein privates, verschlüsseltes Netz nur zwischen deinen Geräten. Der Bot ist nicht öffentlich im Internet. **Tailscale muss auf dem Handy an sein.**

<img src="bilder/handy-inbox.png" alt="Handy-App, Antworten" width="260">

**Einrichten (einmalig):**

1. Tailscale auf dem Laptop und dem Handy installieren, mit demselben Konto anmelden.
2. Die Freigabe einrichten (steht in [INSTALLATION.md](INSTALLATION.md), Abschnitt „App auf dem Handy“).
3. Passwort festlegen: am Laptop unter Einstellungen, **Zugriff vom Handy**.
4. Auf dem Handy die Adresse öffnen, anmelden. Dann zum Startbildschirm hinzufügen: iPhone in Safari über Teilen, „Zum Home-Bildschirm“. Android in Chrome über das Menü, „App installieren“.

**Android-App:** Es gibt zusätzlich eine eigene Android-App ohne Chrome-Leiste. Sie aktualisiert sich selbst. Beim ersten Mal musst du „Unbekannte Apps installieren“ für sie erlauben.

**Bedienen:**

- **Antworten:** Startseite mit allen, die geantwortet haben. Ein Punkt markiert Neues. Rechts wischen antwortet, links wischen erledigt, Antippen zeigt Details.
- **Kampagnen:** per Umschalter oben, mit Schalter zum Starten und Stoppen und den Berichten.
- **Planer:** Die dunkle Leiste unten zeigt, ob der Planer läuft. Daneben **Pausieren** oder **Fortsetzen**. Antippen zeigt die heutigen Kontingente.
- **Aktualisieren:** Liste nach unten ziehen. Sonst lädt die App jede Minute selbst.
- **Mehr:** Menü mit Benachrichtigungen und dem Weg zur PC-Ansicht.

**Benachrichtigungen:** Im Menü **Benachrichtigungen** einschalten und erlauben. Neue Mails und LinkedIn-Nachrichten melden sich dann auch bei geschlossener App, außerdem der Wochenbericht. Auf dem iPhone geht das nur, wenn die App über „Zum Home-Bildschirm“ installiert ist. Der Laptop und der Bot müssen laufen.

**Handy verloren?** Am Laptop unter Einstellungen, **Zugriff vom Handy**, „Alle Geräte abmelden“ und ein neues Passwort setzen. Zusätzlich das Handy in der Tailscale-Verwaltung entfernen: https://login.tailscale.com/admin/machines

**Nicht benutzen:** `tailscale funnel`. Das würde den Bot öffentlich ins Internet stellen.

Ausführlich: [HANDY.md](HANDY.md)

## 14. Datensicherung

Der Bot sichert sich **einmal am Tag** selbst: Kontakte, Kampagnen, Nachrichten, die LinkedIn-Anmeldung, eigene Designs und den Postausgang. Die letzten 14 Stände bleiben, ältere werden gelöscht. Die Sicherungen liegen im Datenordner unter `Sicherungen`.

Unter **Einstellungen → Datensicherung** kannst du:

- **Jetzt sichern** drücken.
- Einen **zweiten Speicherort** eintragen, am besten ein anderes Laufwerk oder die Synology, zum Beispiel `\\DS218\backup`. Der Bot prüft, ob er dort schreiben kann.
- Mit **Wiederherstellen** einen alten Stand zurückholen. Den aktuellen Stand sichert der Bot vorher noch einmal, danach startet er kurz neu.

### Neuer Laptop oder Neuinstallation

So holst du alles auf einen neuen Rechner. Du brauchst nur die Sicherung, am besten vom zweiten Speicherort (Synology oder USB-Stick). Die Wiederherstellung wird regelmäßig automatisch geübt: Auf einer leeren Installation kommen Kontakte, Kampagnen, Notizen, Einstellungen, Zugänge, LinkedIn-Anmeldungen (auch weitere Konten), eigene Designs und der Postausgang identisch zurück. Bei 2000 Kontakten dauert das Einspielen unter einer Sekunde.

1. Den Bot auf dem neuen Rechner installieren und einmal starten (Anleitung Installation). Danach beenden: Rechtsklick auf das Symbol neben der Uhr, *Beenden*.
2. Im Explorer `%LOCALAPPDATA%\OutreachBot\data` öffnen und dort den Ordner `Sicherungen` anlegen, falls er fehlt.
3. Aus der Sicherung den **neuesten Ordner** (er heißt `sicherung-Datum_Uhrzeit`) komplett in diesen Ordner `Sicherungen` kopieren.
4. Den Bot wieder starten, **Einstellungen → Datensicherung** öffnen, den kopierten Stand bei **Wiederherstellen** wählen und bestätigen. Der Bot startet kurz neu.
5. Prüfen: Kontakte und Kampagnen sind da. Wenn du eine Einstellungsdatei `.env` selbst aufgehoben hast, sie jetzt nach `%LOCALAPPDATA%\OutreachBot` kopieren.
6. LinkedIn: Das Programmfenster öffnen. Die Anmeldung kommt aus der Sicherung. Fragt LinkedIn trotzdem nach der Anmeldung, einmal normal anmelden.
7. Am Handy: Tailscale auf dem neuen Rechner mit demselben Konto anmelden und die neue Adresse eintragen, wie in der Installationsanleitung unter „Handy“ beschrieben (Schritte 3 bis 6). Die Adresse ändert sich auf dem neuen Rechner, die Handy-App danach einmal neu öffnen.

**Nicht gesichert** wird die Datei `.env`. Steht dort noch etwas, das nicht unter Einstellungen, Zugänge eingetragen ist, hebe es bitte selbst auf. Die Sicherung enthält Zugangsdaten. Lege sie nur in einen privaten Ordner.

## 15. Wenn etwas nicht klappt

| Problem | Das hilft |
|---|---|
| Doppelklick öffnet nichts | Ein paar Sekunden warten, der Bot startet noch. Sonst Rechtsklick auf das Symbol, **Protokoll anzeigen**. |
| Kein Symbol neben der Uhr | Über das Startmenü „Outreach-Bot“ starten. |
| Der Bot steht still | Auf der Übersicht steht der Grund. Häufig: Arbeitszeit, Pause, schlechte Annahmequote oder eine LinkedIn-Warnung. |
| LinkedIn fragt nach Anmeldung oder Captcha | Im Browser des Bots selbst anmelden bzw. lösen, dann den Planer fortsetzen. |
| LinkedIn-Fenster öffnet sich nicht | Prüfen, ob Google Chrome installiert ist. |
| Handy zeigt „Dein PC ist gerade nicht erreichbar“ | Läuft der Laptop? Ist Tailscale auf beiden Geräten an? Ist das Symbol neben der Uhr da? |
| Postfach lässt sich nicht speichern | GMX und WEB.DE brauchen ein App-Passwort. IONOS das Passwort des Postfachs. |
| Keine KI-Vorschläge | Unter Einstellungen, Zugänge den Schlüssel eintragen. |

Bleibt das Problem, schau zuerst in das passende Erklärvideo (Kapitel 16). Wenn nicht, schick das **Protokoll** (Rechtsklick auf das Symbol neben der Uhr) und beschreibe, was du zuletzt getan hast.

## 16. Erklärvideos

Kurze Videos ohne Ton, mit Untertiteln auf Deutsch. Sie zeigen die echte Oberfläche mit erfundenen Beispieldaten, nie echte LinkedIn-Daten. Sie liegen im Ordner `docs/videos` und lassen sich mit jedem Videoprogramm öffnen.

| Video | Inhalt | Dauer |
|---|---|---|
| [1 Installation](videos/1-installation.mp4) | Herunterladen, installieren, erster Start, Anmeldung | 0:39 |
| [2 Erste Kampagne](videos/2-erste-kampagne.mp4) | Vorlage wählen, Schritte, Kontakte, Stoppen bei Antwort | 0:54 |
| [3 Mail und Inbox](videos/3-mail-und-inbox.mp4) | Mails nach Jahr und Monat, Emoji-Reaktionen, Tastenkürzel J, K, E | 1:05 |
| [4 Handy-App](videos/4-handy-app.mp4) | Antworten, Kampagnen, Termine, Planer, Benachrichtigungen | 0:48 |
| [5 Sicherheit](videos/5-sicherheit.mp4) | Kontoschutz, Limits, Arbeitszeiten, Datensicherung, Team | 0:49 |

Wie die Videos entstehen und wie man sie neu aufnimmt, steht in [videos/README.md](videos/README.md).
