# Outreach-Bot installieren

Zwei Teile: das **Programm auf dem PC** (macht die eigentliche Arbeit) und die **App auf dem Handy**
(Fernbedienung). Du brauchst weder Node.js noch git oder die Eingabeaufforderung.

## 1. Programm auf dem Windows-PC

### Herunterladen

1. Bei GitHub anmelden (das Repository ist privat).
2. Die Seite **Releases** öffnen: https://github.com/minghatsu/outreach-bot/releases/latest
3. Unter „Assets“ die Datei `OutreachBot-Setup-<Version>.exe` herunterladen.

### Installieren

1. Die heruntergeladene Datei doppelklicken.
2. Windows zeigt beim ersten Mal „Der Computer wurde durch Windows geschützt“, weil das Programm
   kein gekauftes Zertifikat hat. Auf **Weitere Informationen** und dann **Trotzdem ausführen** klicken.
3. Im Installer die Häkchen lassen:
   - **Symbol auf dem Desktop**
   - **Beim Anmelden an Windows automatisch starten** (damit Kampagnen nach einem Neustart weiterlaufen)
4. **Installieren**, dann **Fertigstellen**. Der Outreach-Bot startet und öffnet sich in seinem eigenen Programmfenster.

Administratorrechte sind nicht nötig. Google Chrome sollte installiert sein, denn darüber steuert
der Bot LinkedIn. Fehlt es, sagt dir der Installer Bescheid.

### Bedienung

- Der Bot läuft unsichtbar im Hintergrund. Du erkennst ihn am **Symbol im Infobereich** unten rechts
  neben der Uhr (eventuell hinter dem kleinen Pfeil ^).
- **Doppelklick** auf das Symbol oder auf das Desktop-Symbol öffnet das **Programmfenster**: ein
  eigenes Fenster ohne Adress- und Tableiste (technisch Microsoft Edge im App-Modus, das auf
  jedem Windows 11 vorhanden ist, sonst Chrome). Es ist unabhängig von deinem normalen Browser.
- **Fenster schließen beendet den Bot nicht.** Kampagnen laufen im Hintergrund weiter. Ganz
  beenden geht über Rechtsklick auf das Symbol neben der Uhr, *Beenden*.
- **Rechtsklick** auf das Symbol:
  - *Zugangsdaten (.env) bearbeiten*: IONOS-Postfach, API-Keys, Handy-Adresse eintragen.
    Danach speichern und **Neu starten** wählen.
  - *Protokoll anzeigen*: was der Bot zuletzt gemacht hat, hilfreich bei Fehlern.
  - *Datenordner öffnen*, *Neu starten*, *Beenden*.
- Im Startmenü gibt es außerdem „Outreach-Bot“ und „Outreach-Bot beenden“.
- Stürzt der Server ab, startet er von selbst neu (bis zu dreimal in zehn Minuten).

### Einrichtung beim ersten Start

1. Rechtsklick auf das Symbol, **Zugangsdaten (.env) bearbeiten**, `MAIL_USER` und `MAIL_PASSWORD`
   von deinem IONOS-Postfach eintragen, speichern, **Neu starten**.
2. In der Oberfläche unter **Einstellungen** „LinkedIn-Browser öffnen und anmelden“ klicken und dich
   im Chrome-Fenster bei LinkedIn anmelden. Deinen LinkedIn-Namen eintragen und die
   **Aufwärmphase** starten.
3. „IONOS-E-Mail testen“ klicken.

Damit Kampagnen arbeiten, muss der PC an sein und darf nicht in den Ruhezustand gehen
(Einstellungen > System > Bildschirm und Energie > „Ruhezustand“ bei Netzbetrieb auf „Nie“).
Das LinkedIn-Fenster darfst du minimieren, aber nicht schließen.

### Wo liegen meine Daten?

Getrennt vom Programm in `%LOCALAPPDATA%\OutreachBot` (in die Adresszeile des Explorers eingeben):

| Was | Wo |
|---|---|
| Zugangsdaten | `.env` |
| Kontakte, Kampagnen, Verlauf | `data\outreach.db` |
| LinkedIn-Anmeldung | `data\browser-profile` und eine Sicherung in `data\linkedin-session.json` (nicht weitergeben, enthält deine Anmeldung) |
| Protokoll | `logs\outreach-bot.log` |

Updates und Deinstallation lassen diesen Ordner unberührt.

### Datensicherung

Der Bot sichert sich einmal am Tag selbst (Kontakte, Kampagnen, Nachrichten, LinkedIn-Anmeldung,
eigene Designs, Postausgang) in `data\Sicherungen`; die letzten 14 Stände bleiben erhalten.
Unter **Einstellungen → Datensicherung** kannst du:

- **Jetzt sichern** drücken,
- einen **zweiten Speicherort** eintragen, am besten die Synology (`\\DS218\backup`, vorher im
  Explorer einmal öffnen und anmelden) oder ein Laufwerk wie `D:\Sicherung`,
- einen Stand mit **Wiederherstellen** zurückholen. Der aktuelle Stand wird vorher gesichert, der
  Bot startet danach kurz neu.

Nicht gesichert wird die Datei `.env` (steht nur dort etwas, das nicht unter Einstellungen →
Zugänge eingetragen ist, bitte selbst aufheben). Zugangsdaten stehen in der Sicherung nur
verschlüsselt. Den Wiederherstellungs-Schlüssel (Einstellungen → Datensicherung) bitte getrennt aufheben.

**Neuer Rechner?** Den neuesten Ordner `sicherung-…` in `%LOCALAPPDATA%\OutreachBot\data\Sicherungen`
legen und im Bot unter **Einstellungen → Datensicherung** mit dem Wiederherstellungs-Schlüssel vom alten Laptop wiederherstellen. Schritt für Schritt steht es im
Handbuch unter „Neuer Laptop oder Neuinstallation“.

**Bisher mit `npm start` gearbeitet?** Bot beenden, dann den Ordner `data` und die Datei `.env` aus
deinem alten Projektordner nach `%LOCALAPPDATA%\OutreachBot` kopieren und vorhandene Dateien
ersetzen. Danach den Bot wieder starten. Bitte nicht beide Varianten gleichzeitig laufen lassen,
sie würden sich um Port 3000 streiten.

### Updates

Ab Version 0.3.0 aktualisiert sich der Outreach-Bot **automatisch**. Zwei Minuten nach dem Start und
danach alle sechs Stunden schaut er bei GitHub nach einer neuen Version. Gibt es eine, lädt er
sie herunter, prüft die Prüfsumme und installiert sie still im Hintergrund. Eine gerade laufende
LinkedIn- oder E-Mail-Aktion wird vorher noch fertig. Danach startet der Bot von selbst neu, das
dauert etwa eine Minute. Deine Daten bleiben erhalten.

**Sicherheitsnetz:** Vor jedem Update wartet der Bot, bis keine Aktion mehr läuft, sichert die Datenbank und legt die bisherige Version als Kopie zur Seite. Läuft die neue Version nicht (der Server startet nicht oder stürzt in den ersten Minuten ab), kehrt der Bot von selbst zur bisherigen Version zurück und meldet es mit einer Nachricht am Symbol neben der Uhr. Die fehlerhafte Version wird auf diesem Rechner nicht noch einmal geholt, erst die nächste neuere. Die Sicherungen liegen im Datenordner unter *Sicherungen* (Endung „-vorher“).

- Woran du ein Update erkennst: Nach dem Neustart zeigt das Programmfenster einmal „Update auf Version X installiert“ mit den Neuerungen. Die installierte Version steht immer unten links in der Seitenleiste, im Menü des Symbols neben der Uhr und am Handy im Menü.
- Sofort prüfen: Rechtsklick auf das Symbol neben der Uhr, *Nach Updates suchen*.
- Abschalten: in der `.env` die Zeile `AUTO_UPDATE=false` eintragen. Das gilt ab der nächsten Prüfung, ein Neustart ist nicht nötig.
- Von Version 0.2.0 auf 0.3.0 musst du noch einmal von Hand aktualisieren: neue Version wie oben
  herunterladen und einfach drüber installieren.

### Deinstallieren

Windows-Einstellungen > Apps > Installierte Apps > **Outreach-Bot** > Deinstallieren. Deine Daten
in `%LOCALAPPDATA%\OutreachBot` bleiben liegen. Wenn du sie nicht mehr brauchst, löschst du den
Ordner von Hand.

## 2. App auf dem Handy

Die Handy-App kommt nicht aus dem App Store. Sie ist eine Web-App, die du über den Browser auf den
Startbildschirm legst. Danach öffnet sie sich wie eine normale App im Vollbild mit eigenem Symbol.
Sie verbindet sich über **Tailscale** (ein privates, verschlüsseltes Netz nur zwischen deinen
Geräten) mit dem Bot auf deinem PC. Der PC wird dabei nicht ins Internet gestellt.

Einmalig, etwa zehn Minuten:

1. **Tailscale auf dem PC:** https://tailscale.com/download/windows installieren und anmelden,
   zum Beispiel mit deinem Google- oder Microsoft-Konto. In der Verwaltung
   (https://login.tailscale.com/admin/dns) **MagicDNS** und **HTTPS Certificates** einschalten.
2. **Tailscale auf dem Handy:** App „Tailscale“ aus dem App Store bzw. Google Play installieren,
   mit **demselben Konto** anmelden und auf „Verbunden“ stellen.
3. **Freigabe am PC:** Startmenü, „PowerShell“ öffnen und eingeben:
   ```
   tailscale serve --bg http://127.0.0.1:3001
   ```
   Wichtig ist **3001**, nicht 3000. Tailscale zeigt eine Adresse wie
   `https://mein-pc.tail1234.ts.net/`. Die Freigabe bleibt auch nach einem Neustart bestehen.
   **Nicht** `tailscale funnel` benutzen, das würde die App öffentlich machen.
4. **Adresse eintragen:** Rechtsklick auf das Outreach-Bot-Symbol, *Zugangsdaten (.env) bearbeiten*,
   die Adresse ohne `https://` und ohne `/` am Ende eintragen:
   ```
   REMOTE_HOST=mein-pc.tail1234.ts.net
   ```
   Speichern, dann **Neu starten**.
5. **Passwort festlegen:** Am PC in der Oberfläche **Einstellungen** > Karte **Zugriff vom Handy**
   ein Passwort mit mindestens 10 Zeichen speichern.
6. **Auf dem Handy installieren:** Die Adresse aus Schritt 3 im Handy-Browser öffnen und mit dem
   Passwort anmelden. Dann:
   - **iPhone:** in **Safari** öffnen, Teilen-Symbol (Quadrat mit Pfeil), **Zum Home-Bildschirm**.
   - **Android:** in **Chrome** öffnen, Menü mit den drei Punkten, **App installieren** oder
     **Zum Startbildschirm hinzufügen**.

Fertig. Updates der Handy-App kommen automatisch mit jedem Update des PC-Programms, auf dem Handy
musst du nichts neu installieren.

Wie du die Handy-App bedienst und was bei Verlust des Handys zu tun ist, steht in
[HANDY.md](HANDY.md).

## Wenn etwas nicht klappt

| Problem | Lösung |
|---|---|
| Doppelklick auf das Symbol öffnet nichts | Ein paar Sekunden warten, der Server startet noch. Sonst Rechtsklick > *Protokoll anzeigen*. |
| Kein Symbol neben der Uhr | Über das Startmenü „Outreach-Bot“ starten. |
| Protokoll zeigt „EADDRINUSE“ | Port 3000 ist belegt, meist durch ein noch offenes `npm start`-Fenster. Das schließen und *Neu starten*. |
| LinkedIn-Fenster öffnet sich nicht | Prüfen, ob Google Chrome installiert ist. |
| Handy zeigt „Dein PC ist gerade nicht erreichbar“ | PC an? Tailscale auf beiden Geräten verbunden? Outreach-Bot-Symbol neben der Uhr vorhanden? |

## Für später: einen neuen Installer bauen

Der Installer wird von GitHub automatisch gebaut (Workflow „Windows-Installer“ in
`.github/workflows/windows-installer.yml`):

- **Testversion:** In GitHub unter *Actions* > *Windows-Installer* > *Run workflow*. Die Datei liegt
  danach unten auf der Seite des Laufs unter *Artifacts*.
- **Neues Release:** passiert automatisch nach jedem Merge auf `main` (außer reinen Doku-Änderungen). Die Version
  kommt aus `package.json`, wenn sie über dem neuesten Release liegt, sonst wird die Patch-Nummer hochgezählt
  (0.4.0, dann z. B. 0.4.57). Für einen größeren Sprung die Version in `package.json` erhöhen. Von Hand geht es weiter
  über *Actions* > *Windows-Installer* > *Run workflow* mit Häkchen „Als Release veröffentlichen“.

Der Aufbau: `packaging/windows/build.ps1` bündelt den Server mit esbuild, legt Node.js 22 für Windows
(mit geprüfter Prüfsumme) und die Laufzeit-Module dazu, kompiliert den Programmstarter
`OutreachBot.cs` (Symbol im Infobereich) und baut mit Inno Setup den Installer.
