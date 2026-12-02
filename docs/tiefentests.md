# Tiefentests der Kernlogik (Schritt 38)

Prüft Planer, Limits, Sperrlisten, Team-Rechte und zeitversetztes Senden mit Zufallsfällen statt einzelnen Beispielen. Es wird nichts echt gesendet: LinkedIn und E-Mail sind Attrappen.

## Eigenschaftstests: `src/tiefentests.test.ts`
Hunderte zufällige Fälle mit fester Startzahl. Bei einem Fehler steht `[seed N]` in der Meldung, der Fall lässt sich damit genau wiederholen.
- **Limits**: aus beliebigem Müll wird eine gültige Einstellung; Tagesquote nie über dem Limit und nie 0; Arbeitszeit, Aufwärmphase, Wochenlimit; Zählung getrennt je Konto.
- **Sperrlisten**: Vereinheitlichen ist stabil; jede Regel sperrt nur die passenden Leute; Sonderzeichen brechen nichts; Sperren und Entsperren wirken auf laufende Kampagnen.
- **Team-Rechte**: Schlüssel, Sicherung, Update, Team und Datenschutz nur für den Inhaber, in jeder Schreibweise des Pfads; Leser schreiben nie; Mitarbeiter sehen nur eigene, aktive Konten.
- **Planer**: Zufallskampagnen über mehrere Konten, nie über den Limits, nie doppelt, nie an Gesperrte, nie bei Pause; Antwort stoppt alle Kampagnen; drei Fehlversuche beenden einen Schritt.
- **Zeitversetzt senden**: Zufallsabläufe aus Planen, Ändern, Abbrechen und Zeitablauf; nie vor der Zeit, nie nach Abbruch, nie an Gesperrte, höchstens einmal.

## Mutationstest: `scripts/mutationstest.ts`
Baut 50 kleine Fehler absichtlich in den Code ein (zum Beispiel „Wochenlimit ignoriert“) und prüft, ob die Tiefentests anschlagen. Überlebt ein Fehler, fehlt ein Test. Der Code wird nach jedem Versuch sofort zurückgesetzt.

    npx tsx scripts/mutationstest.ts            # alle, ca. 4 Minuten
    npx tsx scripts/mutationstest.ts Wochenlimit # nur passende

Stand: 50 von 50 eingebauten Fehlern erkannt (zuerst 35 von 50, die 15 Lücken wurden mit gezielten Tests geschlossen).

## Gefundene und behobene Fehler
- Sperrliste, Stichwort: ein Stichwort wie „Head of Sales“ traf nicht, wenn im Profiltext doppelte Leerzeichen oder ein Zeilenumbruch standen.
- Sperrliste, Firma: „Müller & Söhne“ traf „Mueller und Soehne“ nicht. Umlaute werden jetzt vereinheitlicht; ältere gespeicherte Regeln wirken weiter.
- Arbeitszeit über Mitternacht (z. B. 20 bis 3 Uhr) wird nicht mehr still gekürzt: Die Einstellungen lehnen sie mit klarer Meldung ab (Oberfläche und Server).

## Bekannte Eigenheit (kein Fehler, nur gemerkt)
- Eine Sperre für `max+x@firma.de` trifft `max@firma.de` nicht (umgekehrt schon).
