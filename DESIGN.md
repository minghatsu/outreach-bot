---
name: Outreach-Bot
description: Ruhiges, dichtes Arbeitswerkzeug für LinkedIn- und E-Mail-Kampagnen
colors:
  bg: "#f4f5f2"
  surface: "#ffffff"
  surface-2: "#f9faf7"
  text: "#1c2321"
  muted: "#66706c"
  line: "#e1e4df"
  accent: "#0f766e"
  accent-soft: "#e2f3f0"
  side: "#17201e"
  side-text: "#c9d2cf"
  side-active: "#23403b"
  side-accent: "#2bb3a3"
  side-focus: "#5fd4c5"
  side-line: "#2b3633"
  side-muted: "#7f8b87"
  on-accent-dark: "#08201d"
  live: "#4ade80"
  paused: "#fbbf24"
  ok: "#15803d"
  ok-soft: "#e7f6ec"
  warn: "#b45309"
  warn-soft: "#fdf3e3"
  err: "#b91c1c"
  err-soft: "#fdecec"
  info: "#1d4ed8"
  info-soft: "#e8eefc"
  dark-bg: "#111615"
  dark-surface: "#192120"
  dark-text: "#e6ebe9"
  dark-accent: "#2bb3a3"
  dark-muted: "#95a19d"
  dark-line: "#2b3633"
  dark-info: "#93b4fd"
  dark-info-soft: "#18244a"
  scrim: "rgba(10, 15, 14, 0.45)"
typography:
  body:
    fontFamily: "Inter, Segoe UI, system-ui, -apple-system, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
  page-title:
    fontFamily: "Inter, Segoe UI, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 650
    letterSpacing: "-0.01em"
  card-title:
    fontFamily: "Inter, Segoe UI, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 600
  kpi:
    fontFamily: "Inter, Segoe UI, system-ui, sans-serif"
    fontSize: "28px"
    fontWeight: 650
    letterSpacing: "-0.02em"
  page-title-mobile:
    fontFamily: "Inter, Segoe UI, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 650
  stat:
    fontFamily: "Inter, Segoe UI, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 650
  control:
    fontFamily: "Inter, Segoe UI, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 500
  label:
    fontFamily: "Inter, Segoe UI, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
  meta:
    fontFamily: "Inter, Segoe UI, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 600
  micro:
    fontFamily: "Inter, Segoe UI, system-ui, sans-serif"
    fontSize: "10px"
    fontWeight: 500
  table-head:
    fontFamily: "Inter, Segoe UI, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 500
    letterSpacing: "0.04em"
rounded:
  sm: "6px"
  md: "8px"
  lg: "10px"
  dialog: "14px"
  pill: "99px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.surface}"
    rounded: "{rounded.md}"
    padding: "7px 14px"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
    padding: "7px 14px"
  card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: "18px"
  badge-ok:
    backgroundColor: "{colors.ok-soft}"
    textColor: "{colors.ok}"
    rounded: "{rounded.pill}"
    padding: "2px 9px"
  nav-item-active:
    backgroundColor: "{colors.side-active}"
    textColor: "{colors.surface}"
    rounded: "{rounded.md}"
    padding: "8px 10px"
---

# Design

Quelle der Wahrheit sind `public/ui/app.css` (Tokens und Bausteine) und `public/ui/shell.js` (Navigation, Icons). Einbindung neuer Seiten: `docs/UI.md`.

## Overview

Ein Arbeitswerkzeug (Operate-Modus), kein Marketing. Dunkle, ruhige Seitenleiste links, helle Arbeitsfläche rechts, ein einziger Akzent in Petrol. Die Oberfläche soll vertraut wirken und in der Aufgabe verschwinden; Charakter entsteht durch Präzision: saubere Tabellen, ehrliche Zustände, klare deutsche Texte. Eigene Gestaltung, bewusst ohne Anlehnung an Waalaxy (kein Lila, keine Maskottchen, keine Weltraum-Motive).

## Colors

- **Akzent `accent`** nur für Hauptaktionen, aktuelle Auswahl und Fortschritt. Nie zur Dekoration.
- **Kanalfarben:** LinkedIn-Schritte in `info` (Blau), E-Mail-Schritte in `accent`, Warteschritte neutral mit gestricheltem Rand.
- **Status:** `ok` Geantwortet und Erfolg, `warn` Pause und Abmeldung, `err` Fehler und riskante Limits, `info` aktiv. Immer als weiche Fläche mit kräftigem Text (`*-soft` + Grundfarbe).
- **Dunkelmodus** über `prefers-color-scheme` oder `data-theme="dark"`; alle Farben als Variablen in `:root`, nie fest im Code.

## Typography

Eine Familie: Inter als variable Schrift, lokal aus `public/ui/fonts/` (kein Internet nötig), Token `--font`; Segoe UI nur als Ersatz, solange Inter lädt. Kleines l mit Bogen (`cv05`), damit l und I unterscheidbar bleiben. Feste Größen in px, Stufen nah beieinander (10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 28); 10 und 11 nur für Zähler und Kanal-Etiketten. Zahlen in Tabellen und Kennzahlen mit `tabular-nums` über die Klasse `num`. Deutsche Zahlenformate über `OB.num()`.

## Layout

- Raster: Seitenleiste 232 px, Inhalt bis 1240 px breit, Abstände in 16-px-Schritten innerhalb von Karten 18 px.
- Ab 1240 px schmaler: Zweispalter (`g-side`) wird einspaltig; auf der Übersicht rücken Quoten und Status nach oben.
- Ab 860 px schmaler: Seitenleiste wird zum Menü hinter dem Knopf oben links.
- Kein horizontales Scrollen der Seite; breite Tabellen scrollen in `table-wrap`.

### Handy-Ansicht (`public/m/`)

Auf dem Handy gibt es eine eigene Ansicht unter `/m/` (eigene Dateien `m.css`, `m.js`), gleiche Tokens wie hier. Übersicht, Inbox und Kampagnen leiten Handys dorthin um; mit `localStorage` `ob-desktop=1` bleibt die PC-Ansicht. Muster dort:

- **Planer-Leiste unten:** Status und Pause/Fortsetzen immer mit dem Daumen erreichbar.
- **Wischzeilen:** Listeneinträge mit Aktionen per Wischen statt kleiner Knöpfe.
- **Blätter mit „Fertig“:** Formulare und Details öffnen als Blatt von unten und schließen über „Fertig“.
- Eingabefelder unter 860 px mit 16 px Schrift, damit das Handy nicht hineinzoomt.
- Seiten, die die PC-Hülle nicht wollen, setzen `data-shell="off"` am `body`.

## Elevation & Depth

Flach. Schatten sind neutrales Schwarz mit niedriger Deckkraft (0,04 bis 0,25), nie farbig. Karten haben eine 1-px-Linie und einen sehr weichen Schatten (`--shadow`), im Dunkelmodus keinen. Dialoge heben sich mit großem weichem Schatten und abgedunkeltem Hintergrund ab. Keine harten Versatzschatten, kein Glas.

## Shapes

Radien 6 bis 10 px, Badges und Zähler als Pillen, Avatare rund mit Initialen. Icons kommen von Lucide (ISC-Lizenz) als eingebettete Pfade in `ICONS` in `shell.js` (24er-Raster, Strich 1,8 bis 2,4); in statischem HTML als `<svg data-i="name"></svg>`, die Hülle füllt sie. Neue Icons aus `lucide-static/icon-nodes.json` übernehmen. Keine Emoji oder Unicode-Zeichen als Icons. Leerzustände mit eigener Illustration über `OB.art(name)` (campaign, contacts, inbox, done, activity, search): Linien in Akzentfarbe auf `accent-soft`, höchstens eine pro Ansicht. Lizenzen: `public/ui/LICENSES.md`.

## Components

- **Buttons:** `btn` (Haupt), `btn sec` (Neben), `btn ghost` (leise), `btn danger` (Löschen), Größen `sm` und `icon`. Haupt-Button höchstens einmal pro Bereich.
- **Karten** `card` mit `card-head`; nie Karten in Karten.
- **Kennzahlen** als ein Streifen `card kpis`, nicht als vier einzelne Karten.
- **Tabellen** mit Kopfzeile in Großbuchstaben, Zeilen-Hover, Personen über `OB.person()`.
- **Leere Zustände** `empty` erklären, was hier erscheinen wird, und bieten den nächsten Schritt als Button.
- **Laden:** Skelett-Balken `skel`, keine Spinner im Inhalt.
- **Rückmeldung:** `OB.toast()` unten rechts, Bestätigungen über `OB.confirm()`; keine Browser-`alert`/`confirm`.
- **Zeitleiste** `timeline` für Sequenzen und Verläufe.
- **Erste Schritte** auf der Übersicht, solange die Einrichtung nicht abgeschlossen ist.

## Do's and Don'ts

- Do: jeden Zustand zeigen (laden, leer, Fehler, pausiert) und Fehler mit Lösung formulieren.
- Do: Daten aus der Datenbank immer mit `OB.esc()` ausgeben; LinkedIn-Links nur über `OB.isLinkedIn()`.
- Do: Limits und Risiken offen anzeigen statt sie zu verstecken.
- Don't: Farbbalken an einer Kartenseite, Verlaufstext, Überschriften mit Vorzeile darüber.
- Don't: neue Farben oder Schriften direkt in Seiten setzen; erst als Token in `app.css` anlegen.
- Don't: Bewegung zur Zierde; Übergänge 150 bis 250 ms und nur für Zustandswechsel, `prefers-reduced-motion` respektieren.
