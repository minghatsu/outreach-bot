# Chrome-Erweiterung

Die Erweiterung zeigt auf LinkedIn ein kleines Fenster mit dem Bot:

- **Profil:** „In den Bot übernehmen“ mit Position, Firma, Headline, Region und Bild, optional gleich einer Kampagne zuweisen und mit Tags versehen. Ist die Person schon im Bot, siehst du die Kontaktkarte und den Kampagnenstatus.
- **Suche und Listen:** Häkchen an jedem Eintrag, unten „Alle“, Kampagne, Tags und „übernehmen“.
- **Weitere Quellen:** Reaktionen (Fenster „Wer hat reagiert“ öffnen), Kommentare unter einem Beitrag, Teilnehmer eines Events, Mitglieder einer Gruppe, Firmen-Mitarbeiter, eigene Kontakte und **Sales Navigator** (Suche und Listen). Die Erweiterung erkennt die Quelle selbst, zeigt sie unten an und setzt auf Wunsch den Tag „Quelle: …“. Ohne Auswahl liest „importieren“ die gewünschte Anzahl (scrollt dabei langsam), mit Häkchen nur die gewählten.
- **Dubletten:** Wer schon im Bot ist, wird ergänzt statt doppelt angelegt. Sales Navigator liefert nur eine interne Kennung statt des Profilnamens; solche Personen werden an Name und Firma erkannt.
- **Kontoschutz:** Beim selbstständigen Blättern und Scrollen gilt ein Tageslimit von 30 Seiten (ca. 300 Profile). Danach geht es am nächsten Tag weiter oder mit Häkchen von Hand.
- **Übersicht:** Am PC unter Kontakte → „Alle Quellen“ filtern, am Handy im Menü „Importiert aus“.
- **Nachrichten:** In einer geöffneten Unterhaltung siehst du die Kontaktkarte aus dem Bot.

Sie liest nur, was auf dem Bildschirm steht. Sie klickt und sendet nichts auf LinkedIn.

## Technik

- Der Bot kopiert die Erweiterung beim Start in `data/chrome-extension` und schreibt Port und Kopplungs-Token in `config.js`.
- In Chrome unter `chrome://extensions` den Entwicklermodus einschalten und „Entpackte Erweiterung laden“ → diesen Ordner wählen.
- Die Erweiterung hat eine feste ID. Der Bot akzeptiert Anfragen unter `/api/ext/*` nur von dieser ID, nur mit Token und nur lokal.
- Nach einem Bot-Update lädt sich die Erweiterung innerhalb von 30 Minuten selbst neu.
