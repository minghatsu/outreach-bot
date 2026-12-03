# Steckbrief: outreach-bot

Persönlicher Ersatz für Waalaxy (LinkedIn + E-Mail, Kampagnen, Inbox, Handy-App) für Sascha (GitHub: minghatsu).
Node ≥ 22.13, TypeScript (tsx), node:sqlite, Express, Playwright. Läuft auf Saschas Windows-Laptop; Handy-Oberfläche per Tailscale.

## Arbeitsregeln
- Sprache: Deutsch (Code-Kommentare, UI, Commits, PR-Texte).
- Nie selbst mergen. PRs bekommen `minghatsu` als Zuständigen (Assignee) und Prüfer.
- Workflow-Dateien (`.github/workflows/`) immer in einem eigenen kleinen PR.
- Nichts echt senden: keine echten LinkedIn-Aktionen oder Mails; Tests nutzen Testdaten (`src/test-setup.ts`, `.test-data*`).
- Prüfung: `/code-review` auf Stufe „low“; lokal nur die betroffenen Tests (`npx tsx --import ./src/test-setup.ts --test src/<datei>.test.ts`), die volle Suite läuft in GitHub.
- Bilder/Screenshots nur von geänderten Seiten.
- Verhalten beim Aufräumen unverändert lassen; Sascha wünscht keine Technik-Erklärungen und keine Aufforderungen zu eigenen Schritten.

## Sparsam arbeiten
- Kurze Antworten ohne Füllsätze (Skill `caveman`); Zahlen, Befehle und Fehlermeldungen wörtlich.
- Kleinste Lösung (Skill `ponytail`): nur ändern, was die Aufgabe braucht, keine neuen Abhängigkeiten ohne Grund.
- Änderungen nur als Diff nennen, nie ganze Dateien wiederholen. Gezielt lesen statt ganze Ordner.
- Terminalausgaben kurz halten (`| tail`, `| head`); RTK kürzt automatisch, wenn installiert.
- Skills nur als geprüfte Texte unter `.claude/skills/` (Herkunft in `QUELLEN.md`); fremde Skripte/Hooks nie ungeprüft übernehmen.
- Ehrlich melden, was getestet ist und was nicht. Commit-/PR-Texte bleiben deutsch, Zusatzzeilen (Co-Authored-By u. a.) bleiben.

## Befehle
- `npm start` / `npm run dev`: Server  ·  `npm run typecheck`  ·  `npm test`  ·  `npm run bundle`
- `npm run test:bild`: Bildvergleich; `npm run bild-referenz`: Referenzbilder bewusst neu erzeugen (nur nach gewollter Design-Änderung).

## Wichtige Pfade
- `src/server.ts` Einstieg, `src/engine.ts` Kampagnen-Ablauf, `src/linkedin.ts` Browser-Steuerung, `src/email.ts` + `src/email/` Versand, `src/inbox/` Import, `src/db.ts` Datenbank
- `public/` Oberfläche (PC + Handy), `android/` App, `extension/` Browser-Erweiterung, `packaging/` Installer
- `docs/fahrplan.md` Reihenfolge der Schritte, `docs/` Handbuch und weitere Anleitungen, `DESIGN.md` / `PRODUCT.md` Leitlinien

## Bildvergleich (`src/visual.test.ts`)
Referenzen in `src/visual/` gelten nur für Plattform und Chromium-Hauptversion aus `src/visual/info.json`. Bei anderer Plattform, anderer Browser-Version oder ohne Browser wird der Test mit Hinweis übersprungen, statt rot zu werden. Rot nach Design-Änderung: `npm run bild-referenz` und neue Bilder mit in den PR.
