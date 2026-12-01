# Mehrere LinkedIn-Konten und Team

## Für den Inhaber (kurz)
1. **Team und Konten** im Menü öffnen (PC) oder am Handy: Menü (oben rechts) → Team und Konten.
2. **LinkedIn-Konto anlegen**, dann „Bei LinkedIn anmelden“. Es öffnet sich ein eigenes Browserfenster mit eigenem Profil, die Anmeldung gilt nur für dieses Konto.
3. Oben rechts (PC) bzw. im Handy-Menü das **Konto wählen**. Alles darunter gehört zu diesem Konto: Kontakte, Kampagnen, Warteschlange, Limits (Einstellungen), Kontoschutz, Pause.
4. **Team-Mitglied anlegen** mit Name, Passwort (mindestens 10 Zeichen) und Rolle. Am Handy meldet es sich mit Name und Passwort an (Tailscale nötig, wie bei dir).

Dein bisheriges Konto heißt jetzt „Hauptkonto“. Nichts ändert sich daran, es gibt keinen Umzug.

## Rollen
| Rolle | darf |
|---|---|
| Inhaber (du, am PC oder mit dem Handy-Passwort) | alles |
| Verwalter | alle Konten und alle Seiten, aber keine Schlüssel, keine Datensicherung, kein Team |
| Mitarbeiter | nur die zugewiesenen Konten: Kontakte, Kampagnen, Warteschlange, Pause. Keine Einstellungen, Inbox, Mail |
| Leser | wie Mitarbeiter, aber nur ansehen |

Rolle, Sperre oder neues Passwort melden alle Geräte dieses Mitglieds sofort ab.

## Wie die Trennung funktioniert
- Jedes Konto: eigenes Browser-Profil (`data/accounts/<Nr>/`), eigene Anmeldung, eigene Limits und Arbeitszeiten, eigener Kontoschutz (Annahmequote, offene Einladungen), eigene Pause (ein Captcha beim einen Konto hält das andere nicht an).
- Der Planer arbeitet die Konten nacheinander ab, nie zwei gleichzeitig im Browser. Jedes Konto hat seine eigene zufällige Pause.
- Eine Person (LinkedIn-Adresse) gehört immer nur zu einem Konto. So schreiben zwei Konten nie dieselbe Person an. Ein Import in Konto B überspringt Personen, die schon zu Konto A gehören (die Antwort nennt die Zahl).
- Chrome-Erweiterung: Wer direkt in eine Kampagne importiert, importiert in das Konto dieser Kampagne, sonst ins Hauptkonto.

## Noch nicht je Konto
Inbox, Mail, Kalender, Berichte und der Inbox-Abruf bei LinkedIn laufen weiter nur für das Hauptkonto und sind nur für Inhaber und Verwalter sichtbar. Das ist der nächste Ausbau.
