# Chrome-Erweiterung

Die Erweiterung zeigt auf LinkedIn ein kleines Fenster mit dem Bot:

- **Profil:** „In den Bot übernehmen“ mit Position, Firma, Headline, Region und Bild, optional gleich einer Kampagne zuweisen und mit Tags versehen. Ist die Person schon im Bot, siehst du die Kontaktkarte und den Kampagnenstatus.
- **Suche und Listen:** Häkchen an jedem Eintrag, unten „Alle“, Kampagne, Tags und „übernehmen“.
- **Nachrichten:** In einer geöffneten Unterhaltung siehst du die Kontaktkarte aus dem Bot.

Sie liest nur, was auf dem Bildschirm steht. Sie klickt und sendet nichts auf LinkedIn.

## Technik

- Der Bot kopiert die Erweiterung beim Start in `data/chrome-extension` und schreibt Port und Kopplungs-Token in `config.js`.
- In Chrome unter `chrome://extensions` den Entwicklermodus einschalten und „Entpackte Erweiterung laden“ → diesen Ordner wählen.
- Die Erweiterung hat eine feste ID. Der Bot akzeptiert Anfragen unter `/api/ext/*` nur von dieser ID, nur mit Token und nur lokal.
- Nach einem Bot-Update lädt sich die Erweiterung innerhalb von 30 Minuten selbst neu.
