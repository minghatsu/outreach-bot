# Abnahmelauf auf frischer Installation (Schritt 45)

Aufruf: `npx tsx scripts/abnahmelauf.ts [Bilderordner]`. Das Skript startet den echten Server mit leerer Datenbank (nichts geht nach außen, LinkedIn und E-Mail sind Attrappen), spielt die Hauptwege durch, öffnet 15 Seiten in vier Ansichten (PC und Handy, hell und dunkel), prüft Konsolenfehler und seitliches Scrollen und macht Bilder. Ergebnis: `ergebnis.json` plus Bilder.

## Ergebnis (2.12.2026): 87 von 87 Punkten ok

| Hauptweg | Geprüft |
|---|---|
| Erststart | Server startet auf leerer Datenbank, Übersicht und „Erste Schritte“ laden |
| Import | CSV mit Umlauten, Dublette und leerer Zeile: 5 Kontakte |
| Kampagne | anlegen, Kontakte eintragen, Liste |
| Inbox | Unterhaltung, Verlauf, gelesen, Antwort zeitversetzt planen |
| Notizen | anlegen, Suche mit Umlaut |
| Vorlagen | anlegen, doppelter Name wird abgelehnt |
| Sperrliste | Firma „Müller & Söhne“ sperrt den Kontakt |
| Berichte | Wochenliste, PDF, CSV |
| Team und zweites Konto | Konto anlegen, Mitarbeiter anlegen, Kontakte der Konten getrennt |
| Backup und Wiederherstellung | Sicherung, Kontakt löschen, zurückspielen, Neustart: Kontakte, Notiz und Zweitkonto wieder da |
| Seiten | 15 Seiten × PC/Handy × hell/dunkel: keine Konsolenfehler, kein seitliches Scrollen |

Update mit Rückfall und Wiederherstellungsprobe laufen als Tests (`app-update-http`, `restore-drill`, `backup`), alle grün. Der Windows-Installer selbst und der Neustart durch den Starter lassen sich nur auf Windows prüfen; das bleibt für den Laptop-Check.

## Gefunden und behoben
- **Handy, zwei oder mehr Konten:** Die obere Leiste war zu breit. Der Menüknopf und „Kampagne starten“ rutschten links aus dem Bild, das Menü war nicht mehr erreichbar. Jetzt zeigt die Leiste am Handy den Planer-Status als Punkt (Text bleibt für Screenreader und im Aufklappfeld) und kürzt den Kontonamen. Test in `src/ui-smoke.test.ts` (360, 390, 412 px).

## Nicht behoben (bekannt)
- Sehr schmale Fenster unter 340 px: Die Leiste mit zwei Konten ist dort noch knapp. Echte Handys sind breiter.
