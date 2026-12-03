# Chaos-Tests (Schritt 51)

Was passiert, wenn mitten im Betrieb etwas wegbricht? Die Tests in `src/chaos.test.ts` spielen das durch. Es geht nichts nach außen: LinkedIn, E-Mail und Datenbank-Sperren sind Attrappen oder lokale Nachbauten.

Immer gilt: Der Bot hält sicher an oder wartet, sendet nichts doppelt, hält die Limits ein und sagt in Klartext, was los ist.

## Was geprüft wird

| Störung | Verhalten |
|---|---|
| **Netz weg** (LinkedIn oder E-Mail) | Der Planer wartet 1, 2, 5, dann 10 Minuten und probiert von selbst wieder. Kein Fehlversuch wird verbraucht, kein Fehlerprotokoll gefüllt, keine dauerhafte Pause. Die Meldung „Keine Internetverbindung“ erscheint unter Hilfe → Probleme. Bei E-Mail pausiert der Planer erst nach 48 Fehlern in Folge (rund 8 Stunden, danach liegt es eher an den Einstellungen) statt nach 3. |
| **Verbindung bricht beim Senden ab** | Unklar, ob die Nachricht ankam: der Schritt wird nie automatisch wiederholt, sondern als „Unklar, bitte im Verlauf nachsehen“ beendet und zur Sicherheit auf das Tageslimit angerechnet. |
| **Postfach oder LinkedIn hängt** | Jeder Schritt hat eine Höchstdauer (5 Minuten). Danach hält der Planer an, meldet „Das Postfach hat nicht rechtzeitig geantwortet“ und wiederholt nichts. |
| **Datenbank gesperrt** (zweites Fenster, Sicherung) | Vor dem Senden: es wird gar nichts gesendet. Nach dem Senden: kurz warten und erneut speichern (die Datenbank wartet nur kurz, damit die Oberfläche nicht einfriert). Bleibt sie gesperrt, steht der Planer still, sendet nichts noch einmal und holt das Speichern nach, sobald sie frei ist. |
| **Festplatte voll** | Wie gesperrt, mit der Meldung „Die Festplatte ist voll …“. Aktion und Fortschritt werden nur zusammen gespeichert (alles oder nichts). |
| **Absturz mitten im Ablauf** | Echte Prozesse werden hart beendet (gleich nach dem Senden und mitten im Speichern, für Nachricht, Einladung und E-Mail). Nach dem Neustart: genau einmal gesendet, Schritt als „unklar“ angehalten, Limit gezählt. |
| **LinkedIn baut die Seite um** | Fehlgeschlagene Schritte zählen nicht als gesendet und verbrauchen kein Limit, nach drei Versuchen klarer Abbruch. Meldet der Selektoren-Wächter einen Umbau, warten die LinkedIn-Schritte, E-Mail läuft weiter, nach der Anpassung geht es von selbst weiter. |
| **Warnung (Captcha) direkt nach dem Senden** | Der Schritt zählt als erledigt, dann hält der Planer an. Nach der Pause geht nichts doppelt raus. |
| **Zufalls-Chaos** | 25 Zufallsläufe mit je 70 Runden aus Netzfehlern, abgebrochenen Verbindungen, Sperren, voller Platte, Neustarts und Pausen. Regeln: nie doppelt gesendet, nie über dem Tageslimit, nie gesendet während Pause oder Warten, der Planer stürzt nie ab und hängt am Ende nicht fest. |

## Gefundene und behobene Fehler
1. **Nachricht doppelt gesendet, wenn die Datenbank nach dem Senden gesperrt war.** Das Ergebnis wurde nicht gespeichert, der Kontakt blieb „fällig“ und bekam die Nachricht beim nächsten Durchlauf noch einmal. Jetzt wird das Ergebnis im Speicher gehalten und nachgeholt; bis dahin sendet der Planer nichts.
2. **Drei Netzausfälle beendeten einen Schritt endgültig.** Ein WLAN-Ausfall über ein paar Stunden hätte viele Kontakte als „fehlgeschlagen“ markiert. Jetzt wartet der Planer.
3. **Hängender Versand blockierte den Planer ewig.** Jetzt gibt es eine Höchstdauer pro Schritt.
4. **„Unklar, ob gesendet“ wurde trotzdem zweimal versucht** (LinkedIn: Textfeld nicht geleert; E-Mail: Verbindung brach beim Übertragen ab). Jetzt nie automatisch wiederholt.
5. **Captcha direkt nach dem Senden:** der Schritt wurde nach der Pause noch einmal gesendet. Jetzt gilt er als erledigt.
6. **Ergebnis halb gespeichert** (Aktion eingetragen, Fortschritt nicht) bei Absturz oder voller Platte. Jetzt in einem Zug.
7. **Beim Neustart gesperrte Datenbank:** die Prüfung auf unterbrochene Aktionen wurde dann übersprungen. Jetzt wird sie wiederholt, bis sie klappt.
8. **E-Mail-Verlauf nicht speicherbar** nach erfolgreichem Versand führte zu einem zweiten Versuch. Jetzt wird nur noch eine Zeile ins Protokoll geschrieben.

## Bekannte Grenzen (kein Test, nur gemerkt)
- Hängt der Browser selbst (nicht nur die Antwort), bleibt die Browser-Warteschlange besetzt, bis das Programm neu gestartet wird. Der Planer hält dafür an und meldet es.
- Ob eine Einladung bei einer Umgestaltung von LinkedIn wirklich ankam, wird nach dem Klick nicht noch einmal geprüft (nur bei Nachrichten).

## Ausführen
    npx tsx --import ./src/test-setup.ts --test src/chaos.test.ts

## Nachbesserungen nach der Abnahme
- „Verbindung verweigert“ gilt nicht als Internetausfall (falscher Anschluss oder Name): normale Fehlerzählung, Hinweis auf die Einstellungen. Ein klares Netzzeichen in derselben Meldung genügt weiterhin.
- Die Wartezeit nach einem Ausfall beginnt wieder bei einer Minute, sobald ein Schritt wirklich durchkommt.
- Ein Fehler vor dem Druck auf „Senden“ gilt als „nichts gesendet“ (neuer Versuch sicher). Erst ab dem Klick ist es unklar.
- Absturz mitten im Senden zählt nur noch für das Tageslimit, ohne den Kontakt für andere Kampagnen zu sperren.
- Die Datenbank wartet nur 250 ms auf eine Sperre, damit die Oberfläche nicht einfriert. Der Planer wiederholt selbst.
- „Ein-/Ausgabefehler“, „nur lesbar“ und „Datei nicht zu öffnen“ gelten als Speicherproblem mit eigener Klartext-Meldung.
- Eine Pause (zum Beispiel wegen Captcha), die nicht gespeichert werden kann, bleibt im Speicher gültig und wird nachgeholt.
