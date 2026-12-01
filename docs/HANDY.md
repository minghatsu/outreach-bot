# Outreach-Bot auf dem Handy

Der Outreach-Bot und der LinkedIn-Browser laufen weiter auf deinem Windows-PC.
Das Handy ist nur die Fernbedienung: Übersicht, Inbox, Kampagnen starten und stoppen,
Planer pausieren.

## So ist es abgesichert

- Die App lauscht weiterhin nur auf `127.0.0.1`. Im Router wird **kein** Port geöffnet.
- [Tailscale](https://tailscale.com) baut ein privates, verschlüsseltes Netz zwischen deinen
  eigenen Geräten auf. `tailscale serve` gibt die App nur in diesem Netz frei, mit
  echtem HTTPS-Zertifikat.
- Für den Tunnel öffnet die App einen eigenen Eingang auf `127.0.0.1:3001` (`REMOTE_PORT`).
  Alles, was dort ankommt, gilt als Zugriff von außen und braucht **immer einen Login**,
  egal was die Anfrage über sich behauptet. Dort ist nur der Hostname aus `REMOTE_HOST`
  erlaubt. Der normale Eingang `localhost:3000` bleibt nur für den PC selbst.
  Das Passwort wird nur als scrypt-Hash gespeichert.
  Das Sitzungs-Cookie gilt 30 Tage ab der letzten Nutzung und ist `HttpOnly`, `Secure` und
  `SameSite=Strict`. Nach 5 Fehlversuchen ist der Login 15 Minuten gesperrt.
- Das Passwort lässt sich nur am PC selbst setzen oder ändern.
- Die installierte App speichert nur die Oberfläche (CSS, JS, Symbole) auf dem Handy,
  keine Kontakte und keine Nachrichten.

**Nicht** `tailscale funnel` benutzen: Funnel stellt die App öffentlich ins Internet.

## Einrichtung (einmalig, ca. 10 Minuten)

### 1. Tailscale auf dem PC

1. Tailscale für Windows installieren: https://tailscale.com/download/windows
2. Anmelden, zum Beispiel mit deinem Google- oder Microsoft-Konto.
3. In der Tailscale-Verwaltung (https://login.tailscale.com/admin/dns) **MagicDNS** und
   **HTTPS Certificates** einschalten.

### 2. Tailscale auf dem Handy

App „Tailscale“ aus dem App Store oder Google Play installieren und mit **demselben Konto**
anmelden. Den Schalter auf „Verbunden“ stellen.

### 3. Die App im privaten Netz freigeben

Im PowerShell-Fenster auf dem PC:

```
tailscale serve --bg http://127.0.0.1:3001
```

Wichtig ist Port **3001**, nicht 3000. Tailscale zeigt danach die Adresse an, zum Beispiel
`https://mein-pc.tail1234.ts.net/`. Das `--bg` sorgt dafür, dass die Freigabe auch nach
einem Neustart bestehen bleibt.

- Freigabe anzeigen: `tailscale serve status`
- Freigabe beenden: `tailscale serve reset`

### 4. Adresse in `.env` eintragen

```
REMOTE_HOST=mein-pc.tail1234.ts.net
```

`REMOTE_PORT=3001` kann so bleiben. Danach den Outreach-Bot neu starten.

- **Mit dem Installer:** Die `.env` öffnest du per Rechtsklick auf das Outreach-Bot-Symbol neben der Uhr,
  *Zugangsdaten (.env) bearbeiten*. Nach dem Speichern dort *Neu starten* wählen. Im Protokoll
  (*Protokoll anzeigen*) steht dann „Zugriff vom Handy: https://…“.
- **Mit `npm start`:** Die `.env` liegt im Projektordner. Im Fenster erscheint nach dem Neustart
  zusätzlich „Zugriff vom Handy: https://…“.

### 5. Passwort festlegen

Am PC http://localhost:3000/settings.html öffnen, Karte **Zugriff vom Handy**, Passwort
(mindestens 10 Zeichen) eingeben und speichern.

### 6. Auf dem Handy installieren

1. Am Handy die Adresse aus Schritt 3 öffnen und mit dem Passwort anmelden.
2. Zum Startbildschirm hinzufügen:
   - **iPhone (Safari):** Teilen-Symbol, dann „Zum Home-Bildschirm“.
   - **Android (Chrome):** Menü mit den drei Punkten, dann „App installieren“ oder
     „Zum Startbildschirm hinzufügen“.

Die App öffnet sich dann im Vollbild mit eigenem Symbol und einer Leiste unten
(Übersicht, Kampagnen, Inbox, Kontakte, Mehr).

## Android-App ohne Chrome (optional)

Wer die Web-App nicht über Chrome nutzen will, installiert die eigene Android-App:

1. Am Handy diesen Link öffnen: https://github.com/minghatsu/outreach-bot/releases/download/android-app/Outreach-Bot.apk
2. Die Datei öffnen und die Installation erlauben („Aus dieser Quelle installieren“, einmalig).
3. Beim ersten Start die Adresse des PCs eintragen (die aus Schritt 3, z. B. `mein-pc.tail1234.ts.net`) und mit dem Passwort anmelden.

Die App ist nur eine Hülle um die Handy-Oberfläche. Alles Weitere kommt vom PC und aktualisiert sich dort.
Tailscale muss weiter auf dem Handy laufen. Handy-Mitteilungen gibt es in dieser App noch nicht.
Eine neue APK lässt sich über die alte installieren; nur wenn Android das ablehnt, die alte App zuerst entfernen.

## So bedienst du die Handy-App

Die Handy-App (`/m/`) ist eine eigene Oberfläche, keine verkleinerte PC-Ansicht. Handys landen
automatisch dort. Über „Mehr“ kommst du jederzeit zur PC-Ansicht zurück.

- **Antworten:** Die App startet mit der Liste der Personen, die geantwortet haben. Neu seit dem
  letzten Öffnen ist mit einem Punkt markiert.
  - Nach **rechts wischen:** in LinkedIn antworten. Das Profil öffnet sich in der LinkedIn-App,
    oder per E-Mail, wenn es kein Profil gibt.
  - Nach **links wischen:** als erledigt markieren, mit „Rückgängig“.
  - **Antippen:** zeigt Details und dieselben Aktionen als Knöpfe.
- **Kampagnen:** Über den Umschalter oben erreichst du die Kampagnen. Jede Kampagne hat einen
  Schalter zum Stoppen und Starten.
- **Planer:** Die dunkle Leiste unten zeigt, ob der Planer läuft. Daneben sitzt der Knopf
  Pausieren oder Fortsetzen. Ein Tipp auf die Leiste öffnet die heutigen Kontingente und die
  letzten Aktionen.
- **Aktualisieren:** Zum Neuladen ziehst du die Liste nach unten. Sonst lädt die App jede Minute
  von selbst neu.

## Erstes Passwort vom Handy festlegen

Normalerweise legst du das Passwort am PC fest. Ist in der `.env` `REMOTE_TAILSCALE_USER=<deine Tailscale-E-Mail>`
eingetragen, kannst du das **erste** Passwort auch am Handy auf der Anmeldeseite festlegen, solange noch keins existiert.
Tailscale meldet dem Bot dabei, wer anfragt; nur dein eigenes Konto wird akzeptiert, öffentliche Anfragen (Funnel) nie.
Ändern oder ersetzen lässt sich ein vorhandenes Passwort weiterhin nur am PC.

## Benachrichtigungen

Neue E-Mails und LinkedIn-Nachrichten melden sich auf dem Handy, auch wenn die App zu ist.
Einschalten: in der Handy-App oben rechts auf das Menü, dann „Benachrichtigungen“, und die Abfrage erlauben.
Es kommt sofort eine Testnachricht. Ausschalten geht an derselben Stelle.

- Auf dem iPhone geht das nur, wenn die App über Teilen > „Zum Home-Bildschirm“ installiert ist und von dort geöffnet wird.
- Mehrere Nachrichten kurz hintereinander werden zu einer Meldung gebündelt.
- Der PC schickt sie über den Push-Dienst deines Handys (Google oder Apple). Der Inhalt ist verschlüsselt und nur für dein Handy lesbar.
- Der PC und der Bot müssen laufen, sonst gibt es nichts zu melden.

## Damit der PC erreichbar bleibt

- **Energieoptionen:** Windows-Einstellungen > System > Bildschirm und Energie >
  „Ruhezustand“ bei Netzbetrieb auf „Nie“ stellen. Der Bildschirm darf ausgehen.
- Tailscale startet mit Windows automatisch.
- Der Outreach-Bot muss laufen. Mit dem Installer erledigt das der Autostart (siehe
  [INSTALLATION.md](INSTALLATION.md)), ohne Installer das offene `npm start`-Fenster.

Ist der PC nicht erreichbar, zeigt die App auf dem Handy eine Seite „Dein PC ist gerade
nicht erreichbar“ mit den Punkten zum Prüfen.

## Wenn das Handy verloren geht

Am PC unter Einstellungen > **Zugriff vom Handy** auf „Alle Geräte abmelden“ klicken und
ein neues Passwort setzen. Zusätzlich in der Tailscale-Verwaltung
(https://login.tailscale.com/admin/machines) das Handy entfernen.

## Gut zu wissen

- „Browser öffnen und anmelden“ (LinkedIn) öffnet das Fenster immer auf dem PC, auch wenn
  du es vom Handy aus antippst.
- Am PC über `localhost` ändert sich nichts. Dort ist kein Login nötig.

### Selbst-Update der Android-App
Die App prüft beim Öffnen (höchstens stündlich) `version.txt` im Release `android-app` und lädt bei neuer Version die APK. Einmalig muss "Unbekannte Apps installieren" für die App erlaubt werden; danach genügt höchstens ein Bestätigungs-Tipp.
