# Oberfläche

Die Oberfläche besteht aus einzelnen HTML-Seiten in `public/`, die sich eine gemeinsame Hülle teilen: Seitenleiste, Planer-Status, Farben und Bausteine. Es gibt keinen Build-Schritt; Express liefert die Dateien direkt aus.

## Seiten

| Seite | Datei | Inhalt | genutzte API |
|---|---|---|---|
| Übersicht | `index.html` | Kennzahlen, Kampagnen, Tagesquoten, Status der Kontakte, letzte Aktionen | `/api/status`, `/api/campaigns`, `/api/contacts` |
| Kampagnen | `campaigns.html` | Liste (`#`), Detail (`#k<ID>`), neue Kampagne (`#neu`), duplizieren (`#dup<ID>`) | `/api/campaigns…` |
| Kontakte | `contacts.html` | Suche, Filter nach Kanal und Kampagne, CSV-Import mit Vorschau, Mehrfachauswahl zum Hinzufügen und Löschen | `/api/contacts…`, `/api/campaigns/:id/enroll` |
| Inbox | `inbox.html` | Alle Unterhaltungen aus LinkedIn und allen IONOS-Postfächern mit Verlauf und Antwortfeld | `/api/inbox/*` |
| Einstellungen | `settings.html` | Verbindungen, Limits mit Risikoeinschätzung, Arbeitstage und -zeiten, Aufwärmphase | `/api/status`, `/api/settings…`, `/api/linkedin/…`, `/api/email/test` |
| E-Mail, Lead-Finder, KI-Assistent, Integrationen | `email.html`, `finder.html`, `ai.html`, `integrations.html` | Modulseiten aus den anderen Teilen | eigene Routen |

Modulseiten erscheinen in der Navigation ausgegraut mit „bald“, solange die Datei fehlt, und werden automatisch aktiv, sobald es sie gibt.

## Eine Modulseite einbinden

Drei Dinge reichen:

```html
<link rel="stylesheet" href="/ui/app.css">
<script src="/ui/shell.js"></script>
<body data-page="email">   <!-- email | finder | ai | integrations -->
  <div class="ob-top"><h1>E-Mail</h1><span class="spacer"></span><button class="btn">Aktion</button></div>
  <div class="card">…</div>
</body>
```

Die Hülle legt die Seitenleiste um den vorhandenen Inhalt. Eine neue Seite außerhalb der vier Module braucht zusätzlich einen Eintrag in `NAV` in `public/ui/shell.js`.

### Hilfsfunktionen (`window.OB`)

| Funktion | Zweck |
|---|---|
| `OB.api(pfad, opts)`, `OB.post(pfad, body)` | JSON-Aufrufe; wirft bei Fehlern mit der Meldung des Servers |
| `OB.guard(fn)` | fängt Fehler ab und zeigt sie als Hinweis unten rechts |
| `OB.toast(text, "err"?)` | kurzer Hinweis |
| `OB.confirm(titel, text, { ok, danger })` | Bestätigungsdialog, liefert `true`/`false` |
| `OB.esc(text)` | HTML maskieren, immer bei Daten aus der Datenbank |
| `OB.fmtDate(sqlZeit)`, `OB.rel(sqlZeit)` | Datum und „vor 2 Stunden“ aus SQLite-UTC-Zeiten |
| `OB.person(kontakt, untertitel)` | Kontakt mit Initialen |
| `OB.stateBadge(state)`, `OB.icon(name)` | Status-Badge, Lucide-Icon (siehe `ICONS` in `shell.js`); in statischem HTML `<svg data-i="name"></svg>` |
| `OB.art(name)` | Illustration für einen Leerzustand, vor das `<b>` in `.empty` setzen: `campaign`, `contacts`, `inbox`, `done`, `activity`, `search` |
| `OB.status`, Ereignis `ob:status` | letzter `/api/status`, alle 30 Sekunden neu |

### Bausteine in `app.css`

`card`, `card-head`, `grid g2|g3|g4|g-auto|g-side`, `stack`, `row`, `btn` (`sec`, `ghost`, `danger`, `sm`, `icon`), `badge` (`ok`, `warn`, `err`, `info`, `accent`), `banner`, `table-wrap` + `table`, `tabs`, `empty`, `meter`, `timeline`/`tl-item`/`step`, `chip`, `preview`, `hint`, `muted`. Farben nur über die Variablen in `:root`; Hell- und Dunkelmodus kommen dann automatisch mit.

## Grenzen der aktuellen API

Diese Punkte brauchen neue Routen im Backend und sind in der Oberfläche bewusst noch nicht drin:

- Bestehende Kampagnen ändern oder löschen (heute: duplizieren)
- Kontakte bearbeiten, Listen oder Tags
- LinkedIn-Anhänge, Bilder und Sprachnachrichten erscheinen in der Inbox nur als Text (oder gar nicht)
- Verlauf der Aktionen über mehrere Tage für ein Diagramm (`/api/status` liefert nur die letzten 30)

## Eigene Designs (z. B. von Freepik)

Eigene Bilder für die leeren Seiten liegen im Datenordner unter `Eigene Designs`
(Windows: `%LOCALAPPDATA%\OutreachBot\data\Eigene Designs`). Sie überstehen Updates und kommen nie ins Repo,
weil die kostenlose Freepik-Lizenz das Weitergeben der Dateien verbietet.

- Hochladen in der Oberfläche: Einstellungen → Eigene Designs → „Bild wählen“. Ordner öffnen dort oder im Tray-Menü („Eigene Designs öffnen“).
- Oder direkt in den Ordner legen, Dateiname bestimmt die Seite: `kampagnen`, `kontakte`, `antworten`, `erledigt`, `aktivitaet` (oder `aktivität`), `suche`, jeweils `.png`, `.jpg`, `.webp` oder `.svg`.
- Server: `src/designs/routes.ts` (`GET /api/designs`, `POST|DELETE /api/designs/:platz`, Auslieferung unter `/eigene-designs/`, SVG ohne Skripte). Oberfläche: `OB.art()` nimmt das eigene Bild, sonst die eingebaute Zeichnung.
- Sobald eigene Bilder da sind, steht die Quellenangabe (Standard „Illustrationen von Freepik“, änderbar in den Einstellungen) klein unten in der Seitenleiste. Das verlangt die kostenlose Freepik-Lizenz.

## Auswertung, Warteschlange und Schnellstart (nach dem Vorbild von Waalaxy)

Übernommen wurden nur Aufbau und Abläufe, nicht Logo, Farben, Bilder oder Texte.

- `OB.newCampaignMenu()` zeigt den Knopf „Neue Kampagne“ mit einem Menü für Vorlagen. Die Links gehen auf `/campaigns.html#neu-li|invite|multi|mail`, und „Alle Vorlagen“ geht auf `#neu`.
- `OB.seqSummary(steps)` fasst eine Sequenz in einer Zeile zusammen, zum Beispiel „Besuch + Einladung + 2 Nachrichten“.
- `OB.drawInsights(el, daten, auswahl)` zeigt die Annahme- und Antwortquote, vier Kacheln für die gesendeten Aktionen und ein Tagesdiagramm. Es wird auf der Übersicht und im Kampagnen-Detail unter „Auswertung“ benutzt.
- Im Kampagnen-Detail steht links „Schritte“ mit der Zahl aktiver Kontakte pro Schritt. Ein Klick auf einen Schritt filtert die Tabelle.
- Die Seite `queue.html` (Warteschlange) zeigt die geplanten Aktionen nach Kanal, Kampagne und Art der Aktion.
- Diese Seiten nutzen zwei Schnittstellen, die nur lesen:
  - `GET /api/insights?days=7..90&campaign=<id>`
  - `GET /api/queue?limit=1..2000`

  Beide liegen in `src/insights/routes.ts`.
