# Automatischer Kreislauf (Merge und Update)

Threads öffnen ihren Pull Request und fertig. Sascha muss nichts anklicken.

1. Thread pusht auf `claude/...`, öffnet den PR und weist ihn `minghatsu` zu (kein Entwurf).
2. Tests und Build laufen (Workflow „Windows-Installer“).
3. Sind alle Prüfungen grün, mergt der Workflow „Auto-Merge“ den PR per Squash und löscht den Branch.
4. Danach startet er das Release; der Auto-Updater holt es.

Grenzen: nur `claude/`-Branches aus diesem Repo, nur mit Zuweisung an `minghatsu`, nur bei grünen Prüfungen,
nie bei Änderungen unter `.github/workflows/` (die bestätigt Sascha weiter selbst mit „Ja, mergen“).
Code-/Security-Review machen die Threads vor dem Öffnen des PRs.
