# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Eine Person: Sascha, der das Tool allein und nur für sich nutzt. Sascha macht Kaltakquise über LinkedIn und E-Mail und hatte dafür bisher Waalaxy Pro abonniert. Die App läuft lokal auf Saschas Windows-11-Rechner und wird im Browser unter `localhost` bedient. Sascha prüft den Code nicht im Detail und verlässt sich darauf, dass das Tool sicher und vorsichtig arbeitet.

## Product Purpose

Ein eigener Ersatz für Waalaxy mit dem Funktionsumfang des Business-Tarifs: LinkedIn-Kampagnen (Profilbesuch, Einladung, Nachrichten) und E-Mail in einer gemeinsamen Sequenz, vollautomatisch innerhalb niedriger, zufälliger Limits. Erfolg heißt: Antworten von passenden Kontakten, ohne dass das LinkedIn-Konto gesperrt wird.

## Positioning

Läuft lokal mit Saschas eigener LinkedIn-Sitzung und eigenem IONOS-Postfach, ohne Cloud-Dienst und ohne Abo. Bewusst vorsichtiger als kommerzielle Tools: niedrigere Standardlimits, Arbeitszeiten, Aufwärmphase und automatischer Stopp bei Warnzeichen.

## Operating Context

- Rechner: Windows 11, `npm start`, Oberfläche unter http://localhost:3000
- LinkedIn über einen sichtbaren Chrome (Playwright) mit gespeicherter Anmeldung
- E-Mail über IONOS (SMTP und IMAP), Zugangsdaten in `.env`
- Kontakte kommen als CSV, z. B. aus dem Sales Navigator; weitere Quellen über die Module (Lead-Finder, Integrationen)
- Gebaut in Ausbaustufen in parallelen Threads; Module unter `src/<modul>/` und `public/<modul>.html`

## Capabilities and Constraints

- Sprache der Oberfläche: Deutsch, Du-Form
- Nur lokal erreichbar; schreibende Anfragen nur mit `application/json` (siehe `src/security.ts`)
- LinkedIn-Einladungsnotiz höchstens 300 Zeichen
- Die LinkedIn-Nutzervereinbarung verbietet Automatisierung; das Tool senkt das Risiko, kann es aber nicht ausschließen
- Offen: Sales Navigator ja oder nein

## Evidence on Hand

Keine echten Kontakte, Kunden oder Ergebnisse im Repository. Screens und Tests nutzen erfundene Beispieldaten; keine Zahlen oder Erfolge erfinden und als echt darstellen.

## Product Principles

1. Kontosicherheit vor Tempo: Limits und Pausen sind sichtbar und verständlich.
2. Sascha soll jederzeit sehen, was der Planer gerade tut, und ihn mit einem Klick stoppen können.
3. Klare deutsche Sprache statt Fachjargon; Fehler sagen, was zu tun ist.
4. Alles bleibt auf Saschas Rechner.
