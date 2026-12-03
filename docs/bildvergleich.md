# Bild-Vergleichstests (Schritt 49)

Damit Design-Rückschritte automatisch auffallen, fotografiert `src/visual.test.ts` die Hauptseiten und legt sie über die Referenzbilder in `src/visual/`.

- **Umfang:** 10 Seiten (Übersicht, Kontakte, Kampagnen, Kampagnen-Detail, neue Kampagne, Inbox, Termine, Berichte, Einstellungen, Hilfe) auf PC (1440×900) und Handy (390×844), jeweils hell und dunkel, dazu die Handy-App. Zusammen 42 Bilder.
- **Stabil:** Uhr und Zeitzone sind festgelegt, alle Zeitstempel in den Testdaten ebenfalls, Animationen und Schreibmarke aus, Schrift (Inter) kommt aus dem Repo. Erlaubt sind kleine Farbabweichungen einzelner Punkte (je Kanal bis 24 von 255) und 0,15 % abweichende Punkte.
- **Prüfen:** `npm run test:bild` (läuft auch in `npm test`). Bei Abweichung liegen Vorher, Nachher und ein Unterschiedsbild (Abweichung in Rot) im Temp-Ordner unter `outreach-bildvergleich`; der Pfad steht in der Fehlermeldung.
- **Gewollte Design-Änderung:** `npm run bild-referenz` erzeugt die Referenzbilder neu. Die neuen Bilder gehören mit in den Pull Request, so sieht man Vorher/Nachher im Diff.
- **Grenzen:** Referenzbilder gelten nur für Plattform und Chromium-Hauptversion, mit denen sie erzeugt wurden (aktuell Linux, siehe `src/visual/info.json`); bei anderer Plattform, anderer Browser-Version und ohne Browser wird der Test mit Hinweis übersprungen. In der GitHub-Prüfung läuft er erst, wenn dort ein Browser installiert ist (eigene kleine Workflow-Änderung).
