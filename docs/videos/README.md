# Erklärvideos

Sieben kurze Videos ohne Ton, mit deutschen Untertiteln. Sie zeigen die echte Oberfläche des Bots mit **erfundenen Beispieldaten**. Es sind nie echte LinkedIn-Daten zu sehen. Nichts davon ist veröffentlicht.

| Datei | Inhalt |
|---|---|
| `1-installation.mp4` | Herunterladen, installieren, Programmfenster, erster Start |
| `2-erste-kampagne.mp4` | Vorlage wählen, Schritte, Kontakte, Stoppen bei Antwort |
| `3-mail-und-inbox.mp4` | Mails nach Jahr und Monat, Emoji-Reaktionen, Tastenkürzel J, K, E, später senden |
| `4-handy-app.mp4` | Antworten, Kampagnen, Termine, Planer, Benachrichtigungen |
| `5-sicherheit.mp4` | Kontoschutz, Selbsttest, Limits, Arbeitszeiten, Datensicherung, Neuer Laptop, Probleme, Team |
| `6-kontakte-und-sperrliste.mp4` | Import-Assistent, Fehlerbericht, Rückgängig, Sperrliste |
| `7-berichte-und-kontaktpflege.mp4` | Wochenbericht, PDF und CSV, Kampagnenvergleich, Kontaktpflege |

Format: MP4 (H.264), PC-Videos 1920×1080, Handy-Video 780×1688.

## Neu aufnehmen (nach einer Änderung der Oberfläche)

1. Beispiel-App starten (eigener Datenordner, keine LinkedIn-Verbindung, Planer pausiert, Postfach ist eine Attrappe):
   `DEMO_DIR=/tmp/demo PORT=3555 node --import tsx docs/videos/aufnahme/demo-server.ts`
2. In einem zweiten Fenster ein Video aufnehmen, zum Beispiel:
   `node docs/videos/aufnahme/v1-erste-kampagne.mjs docs/videos`
   Die Handbuch-Bilder entstehen genauso: `node docs/videos/aufnahme/bilder.mjs docs/bilder`
   (Ziel ist der Ordner für die fertige Datei. Es braucht Playwright mit Chromium und `ffmpeg`.)
3. Die Abläufe stehen in `aufnahme/v*.mjs`. Untertitel und Zwischenkarten sind dort als Text eingetragen und leicht zu ändern. `aufnahme/lib.mjs` blendet Mauszeiger, Untertitel und Karten ein und setzt die Bilder zum Video zusammen.

Hinweis: Das Aufnahmeskript klickt keine Knöpfe, die nach außen wirken (zum Beispiel „Browser öffnen und anmelden“). In `3-mail-und-inbox` wird die Antwort auf „Reaktion setzen“ nachgestellt, weil die Beispiel-App nicht mit LinkedIn verbunden ist.
