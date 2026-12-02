# Dauerlauf-Test (Schritt 36)

Aufruf: `npm run dauerlauf -- --hours 72 --contacts 3000`. Der Planer arbeitet im Zeitraffer 72 Stunden mit Attrappen für LinkedIn und E-Mail (nichts geht nach außen), mit einer Ruhezustand-Pause von 10 Stunden. Die Prüfungen laufen als `src/dauerlauf.test.ts` bei jedem `npm test`.

**Ergebnis (2000 Kontakte, 72 h, ca. 6.600 Aktionen):** Speicher (Heap) konstant bei 60 MB, Datenbank 1,8 MB, Schreibprotokoll der Datenbank 4,8 MB, Programmprotokoll praktisch leer. Keine doppelten Sendungen, kein Wochenlimit überschritten, nach dem Aufwachen kein Schub an Aktionen.

**Gefunden und behoben**
- Das Windows-Protokoll wurde nur beim Programmstart gekürzt und wuchs im Dauerbetrieb ohne Grenze. Jetzt Wechsel ab 5 MB, drei Dateien (höchstens ca. 15 MB).
- Absturz oder Stromausfall mitten im Senden konnte beim Neustart dieselbe Nachricht noch einmal senden. Jetzt wird vor dem Senden vermerkt, was gerade läuft. Bleibt der Vermerk nach einem Absturz stehen, wird der Eintrag angehalten („Unklar, ob gesendet“) statt doppelt zu senden.
- Nach dem Ruhezustand zeigte die Übersicht kurz „Planer reagiert nicht“. Der Rechner erkennt jetzt das Aufwachen und zählt es als Lebenszeichen.
- Eine tote Postfach-Verbindung nach dem Ruhezustand konnte den Planer anhalten. Die Abfrage bricht nach 5 Minuten ab.
- Tausende fällige Besuche am Tageslimit hielten eine E-Mail-Kampagne dahinter auf (nur die ersten 200 Einträge wurden geprüft). Der Planer sucht jetzt seitenweise weiter.
- Zeitumstellung (Ende März, Ende Oktober): Arbeitszeit und Tagesquote geprüft, stimmig.

**Nicht prüfbar mit Attrappen:** echter Browser (Chrome nach dem Aufwachen) und der echte Laptop. Das bleibt für den Echtlauf.
