# Bewegung und Interaktion (Schritt 50)

Grundsatz: Bewegung zeigt, was passiert ist, und nichts weiter. Höchstens 0,4 Sekunden, ruhig auslaufende Kurve (`--ease`), nur `transform` und `opacity`, wo viele Zeilen im Spiel sind. Wer „Bewegung reduzieren“ eingeschaltet hat, sieht keine Zierbewegung mehr. Der Test `src/motion.test.ts` hält das fest.

## Liste aller Animationen und Urteil

| Wo | Was | Dauer | Urteil |
|---|---|---|---|
| Seitenleiste (app.css) | Pfeil dreht, Leiste fährt am Handy ein | 0,15 / 0,2 s | behalten, Kurve auf `--ease` vereinheitlicht |
| Schaltflächen | Druck: leicht verkleinern | 0,12 s | behalten |
| Meldung (Toast) | kurz einblenden | 0,18 s | behalten |
| Platzhalter (.skel) | Schimmer | 1,4 s Schleife | behalten, bei reduzierter Bewegung aus |
| **Fenster (dialog)** | sprangen hart auf | neu 0,18 s | **neu**: sanft einblenden, Hintergrund blendet ein |
| Kontakte-Seitenpanel | schiebt von rechts | 0,22 s | behalten |
| Kampagnen: Schritt aufklappen | Pfeil, Inhalt blendet ein | 0,18 s | behalten |
| Kampagnen: „zum Schritt scrollen“ | sanftes Scrollen | – | **geändert**: bei reduzierter Bewegung sofort |
| Integrationen: „zum Formular scrollen“ | sanftes Scrollen | – | **geändert**: ebenso |
| Handy: Wischen, Blatt, Schalter, Ziehen zum Aktualisieren | Federkurven | 0,2 bis 0,3 s | behalten; Pfeile, Schaltflächen-Druck und Quellenliste jetzt auch bei reduzierter Bewegung ohne Übergang |
| Mail: Zeilen, Ein- und Ausblenden, Absenden, Rückgängig | Übergänge und Ausflug | 0,11 bis 0,3 s | behalten |
| Mail: leere Liste | blendet ein | 0,15 s | behalten, bei reduzierter Bewegung jetzt aus |
| Mail: Rückgängig-Balken | läuft 10 s ab | 10 s | behalten: zeigt die Restzeit an, ist Information |
| Posteingang: Avatar „gesehen“ | kurzer Hüpfer | 0,35 s | behalten, bei reduzierter Bewegung aus |

Entfernt wurde nichts. Es gibt keine Seitenübergänge und keine Dauerschleifen außer Platzhalter und Lade-Kreisel, so soll es bleiben.

## Rückmeldung bei Klick und Tipp

- Neu: Tippen auf Kampagnen-Karten, Listenzeilen, Schritte, Chips und Vorlagen färbt sofort ein (`:active`). Am Handy gibt es kein „klebendes“ Hover mehr (`@media (hover: none)`).
- Neu: `touch-action: manipulation` auf Schaltflächen, Links und Auswahlfeldern entfernt die Doppeltipp-Wartezeit; Tipp-Aufblitzen des Browsers ist aus.

## Ruckeln

Lange Listen (Mail, Kontakte) laufen mit `content-visibility` und nur `transform`/`opacity`. Höhe wird nur beim Entfernen einer einzelnen Zeile bewegt. Nichts davon wurde verändert.

## Bilder

Vorher/Nachher: `vorher-nachher/bewegung/fenster-oeffnen-vorher-nachher.png`. Ruhezustände sehen unverändert aus, Referenzbilder der Bildvergleichstests müssen deshalb nicht erneuert werden.
