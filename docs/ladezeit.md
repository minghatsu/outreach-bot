# Ladezeit (Schritt 56)

Gemessen wird, wann eine Seite **bedienbar** ist: die erste echte Zeile oder Karte ist sichtbar und alle grauen Platzhalter sind weg.
Testbestand: **20.000 Kontakte, 3.000 Unterhaltungen** (E-Mail und LinkedIn, je 3 Nachrichten), echter Server, Chromium.
Handy = 390 px breit, Prozessor 4-fach gebremst, Netz wie 4G über Tailscale (10 Mbit/s, 60 ms). Wert = Mitte aus 7 Durchläufen.

Messen: `npm run ladezeit` (Bericht in der Konsole, `npx tsx scripts/ladezeit.ts bericht.json` speichert ihn).
Größe ändern: `LADEZEIT_KONTAKTE=20000 LADEZEIT_UNTERHALTUNGEN=3000 LADEZEIT_WIEDERHOLUNGEN=7`.

## Ergebnis

| Seite | vorher | nachher | geladene Daten vorher → nachher |
|---|---|---|---|
| Übersicht (Start) | 816 ms | **129 ms** | 11,4 MB → 0,1 MB |
| Kalender | 768 ms | **113 ms** | Kontaktliste lädt jetzt im Hintergrund |
| Neue Kampagne (Editor) | 773 ms | **104 ms** | 11,4 MB → 0,2 MB |
| Kontakte (20.000 Zeilen) | 830 ms | **737 ms** | Liste bleibt nötig (1,3 s → 0,3 MB gepackt) |
| Inbox | 196 ms | 189 ms | unverändert, war schon schnell |
| Handy-App (gebremst) | 401 ms | 424 ms | unverändert (Schwankung), war schon schnell |

Alle Hauptseiten sind bei 20.000 Kontakten **unter 1 Sekunde** bedienbar (Ziel: unter 2 Sekunden).
Messwerte schwanken auf einem Rechner um etwa ±100 ms; entscheidend sind die großen Sprünge.

## Was war langsam und was wurde geändert

1. **Übersicht und Kampagnen-Editor luden die komplette Kontaktliste (11 MB)**, die Übersicht nur, um zu zählen.
   Jetzt: Übersicht fragt nur die Zahl ab (`GET /api/contacts/count`), der Editor nimmt für den Beispielkontakt die neuesten 200 (`GET /api/contacts?limit=200`).
2. **Kalender wartete auf die Kontaktliste**, obwohl sie erst beim Tippen eines Namens gebraucht wird. Sie lädt jetzt im Hintergrund; Speichern und „Neuer Termin aus Kontakt“ warten bei Bedarf darauf.
3. **Kontaktliste auf dem Server**: Das Profilbild wurde für jede der 20.000 Zeilen einzeln gesucht, die Sperr-Prüfung kopierte jede Zeile. Jetzt ein gemeinsamer Abruf und Ergänzen an Ort und Stelle: 440 ms → 170 ms.
4. **Kontakte-Seite**: Die drei Abfragen (Kontakte, Kampagnen, Zuordnung) liefen nacheinander, jetzt gleichzeitig.

## Weiter beobachten

- Die Kontakte-Seite braucht die ganze Liste im Browser (Suche, Filter, Listenzähler). Reicht es später nicht mehr, zuerst die neuesten 100 Zeilen zu zeigen und den Rest nachzuladen.
- Gepackt (gzip) ist die Kontaktliste 0,3 MB; über Tailscale ist sie kein Problem. Das Handy lädt sie gar nicht.

## Grenzwerte im Test

- `src/ladezeit.test.ts` (10.000 Kontakte, 1.500 Unterhaltungen, nur wo ein Browser installiert ist): jede Hauptseite unter 1,5 bis 2 Sekunden bis bedienbar; Übersicht, Editor und Handy-App laden weniger als 1,5 MB; Kontaktliste unter 1,5 s.
- `src/performance.test.ts` (immer): Anzahl-Abruf, Begrenzung, Profilbild des jüngsten Gesprächs, 10.000 Kontakte in unter 15 s.
