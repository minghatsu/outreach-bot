# Mehrere LinkedIn-Konten und Team

## Für den Inhaber (kurz)
1. **Team und Konten** im Menü öffnen (PC) oder am Handy: Menü (oben rechts) → Team und Konten.
2. **LinkedIn-Konto anlegen**, dann „Bei LinkedIn anmelden“. Es öffnet sich ein eigenes Browserfenster mit eigenem Profil, die Anmeldung gilt nur für dieses Konto.
3. Oben rechts (PC) bzw. im Handy-Menü das **Konto wählen**. Alles darunter gehört zu diesem Konto: Kontakte, Kampagnen, Warteschlange, Limits (Einstellungen), Kontoschutz, Pause.
4. **Team-Mitglied einladen**: Name und Rolle wählen, „Einladungslink erstellen“, Link kopieren und schicken. Die Person wählt ihr Passwort selbst (mindestens 10 Zeichen). Der Link gilt 7 Tage und nur einmal und wird nur dir gezeigt (gespeichert ist nur ein Fingerabdruck). „Stattdessen mit Passwort anlegen“ geht weiterhin. Am Handy meldet sich das Mitglied mit Name und Passwort an (Tailscale nötig, wie bei dir).
5. **Rolle ändern, sperren, Konten zuweisen** geht direkt in der Mitgliedskarte, je ein Klick. **Wer hat was getan** steht ganz unten auf der Seite (Anmeldungen, Team-Änderungen, Löschungen, Exporte, Kampagnen, Import, Pause). Das Protokoll enthält keine Kontaktnamen und wird nach 12 Monaten gekürzt, nur Löschnachweise bleiben.

Dein bisheriges Konto heißt jetzt „Hauptkonto“. Nichts ändert sich daran, es gibt keinen Umzug.

## Rollen
| Rolle | darf |
|---|---|
| Inhaber (du, am PC oder mit dem Handy-Passwort) | alles |
| Verwalter | alle Konten und alle Seiten (auch Inbox, Mail, Kalender, Berichte), aber keine Schlüssel, keine Datensicherung, kein Team |
| Mitarbeiter | nur die zugewiesenen Konten: Kontakte, Kampagnen, Warteschlange, Pause. Keine Einstellungen, Inbox, Mail |
| Leser | wie Mitarbeiter, aber nur ansehen |

Rolle, Sperre oder neues Passwort melden alle Geräte dieses Mitglieds sofort ab.

## Wie die Trennung funktioniert
- Jedes Konto: eigenes Browser-Profil (`data/accounts/<Nr>/`), eigene Anmeldung, eigene Limits und Arbeitszeiten, eigener Kontoschutz (Annahmequote, offene Einladungen), eigene Pause (ein Captcha beim einen Konto hält das andere nicht an).
- Der Planer arbeitet die Konten nacheinander ab, nie zwei gleichzeitig im Browser. Jedes Konto hat seine eigene zufällige Pause.
- Eine Person (LinkedIn-Adresse) gehört immer nur zu einem Konto. So schreiben zwei Konten nie dieselbe Person an. Ein Import in Konto B überspringt Personen, die schon zu Konto A gehören (die Antwort nennt die Zahl).
- Chrome-Erweiterung: Wer direkt in eine Kampagne importiert, importiert in das Konto dieser Kampagne, sonst ins Hauptkonto.

## Inbox, Mail, Kalender und Berichte je Konto
Auch diese Seiten zeigen immer nur das oben gewählte Konto. Beim Umschalten lädt die Seite neu (PC und Handy).
- **Inbox (LinkedIn):** Jedes Konto hat seine eigenen Unterhaltungen, Zähler, Tags, Abrufstatus und seinen eigenen Schalter „LinkedIn-Import“. Der Abruf läuft je Konto mit dessen eigenem Browserfenster, nacheinander, nie zwei Konten gleichzeitig. Ein Konto ohne bestätigte LinkedIn-Anmeldung wird nicht abgerufen. Antworten aus der Inbox zählen gegen die Limits dieses Kontos.
- **Mail:** Die Postfächer bleiben für alle gemeinsam (ein Abruf alle 5 Minuten). Jede Mail kommt in das Konto des Kontakts, dessen E-Mail-Adresse passt, sonst ins Hauptkonto. Wird der Kontakt später angelegt, zieht die Unterhaltung zu seinem Konto um. Die Mail-Reiter in der Inbox zeigen bei weiteren Konten nur die Ungelesenen dieses Kontos.
- **Kalender:** Termine und Anfragen gehören zum Konto, in dem die Nachricht ankam bzw. der Termin angelegt wurde. Meeting-Link und „Termine automatisch erkennen“ gelten je Konto. Die Erinnerung vor einem Termin kommt für alle Konten aufs Handy.
- **Berichte und Zahlen:** Wochenbericht, Kampagnenvergleich, Auswertung und Kontingente zählen nur das gewählte Konto. Jedes Konto bekommt seinen eigenen Wochenbericht am Montag (bei mehreren Konten steht der Kontoname in der Meldung).
- **Rechte:** Mitarbeiter und Leser sehen weiterhin keine Inbox, keine Mail, keinen Kalender und keine Berichte. Verwalter sehen alle Konten, der Inhaber alles.

Bestehende Daten bleiben beim Hauptkonto, es gibt keinen Umzug.
