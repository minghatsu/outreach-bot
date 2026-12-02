# Beschäftigtendatenschutz bei Team und Konten (ENTWURF)

> **ENTWURF, keine Rechtsberatung.** Vor jeder Nutzung oder Veröffentlichung prüft ein Fachanwalt (Arbeits- und Datenschutzrecht). Platzhalter in [eckigen Klammern] sind auszufüllen. Stand: 2.12.2026.

Gilt, sobald ein Nutzer Teammitglieder einlädt (Verwalter, Mitarbeiter, Leser). Der Nutzer ist dann **Arbeitgeber und Verantwortlicher** für deren Daten; bei gehostetem Betrieb tritt der Anbieter als Auftragsverarbeiter hinzu (siehe [avv.md](avv.md)).

## 1. Welche Beschäftigtendaten entstehen
| Daten | Wo | Zweck |
|---|---|---|
| Name, Rolle, zugewiesene Konten, Passwort-Fingerabdruck (scrypt), Sperrstatus | Team und Konten | Zugang und Rechte |
| Aktivitätsprotokoll: wer, wann, was (Anmeldung, Team-Änderung, Export, Löschung, Import, Kampagne, Pause) | unten auf der Team-Seite | Sicherheit, Nachvollziehbarkeit, Löschnachweis |
| Aktionen in Kampagnen (welches Konto, welche Aktion) | Aktionsliste | technische Steuerung, Limits |
| Einladungslink (nur Fingerabdruck gespeichert, 7 Tage, einmal) | Team | Konto anlegen ohne Passwortweitergabe |

Das Protokoll enthält **keine** Kontaktnamen und Nachrichteninhalte. Es wird nach 12 Monaten gekürzt, Löschnachweise bleiben.

## 2. Rechtsgrundlage (Vorschlag, Anwalt prüfen)
- Durchführung des Beschäftigungsverhältnisses und Sicherheit der Systeme: § 26 Abs. 1 BDSG, Art. 88 DSGVO; hilfsweise Art. 6 Abs. 1 lit. f DSGVO.
- Keine Verhaltens- und Leistungskontrolle als Zweck. Das Aktivitätsprotokoll dient der Nachvollziehbarkeit sicherheitsrelevanter Vorgänge, nicht der Auswertung einzelner Personen. Es gibt keine Auswertung „Produktivität je Mitarbeiter“ [bestätigen, falls später Berichte je Nutzer kommen].
- Einwilligung ist im Arbeitsverhältnis meist nicht freiwillig (§ 26 Abs. 2 BDSG) und wird deshalb nicht als Grundlage genutzt.

## 3. Pflichten des Arbeitgebers
1. Information der Teammitglieder vor dem ersten Login (Art. 13 DSGVO): Welche Daten, Zweck, Dauer, Rechte. Vorlage: [Anwalt erstellen lassen]; kurzer Hinweistext in der Einladung [zu ergänzen].
2. Mitbestimmung: Bei bestehendem Betriebsrat ist die Einführung einer Software, die Verhalten oder Leistung überwachen kann, mitbestimmungspflichtig (§ 87 Abs. 1 Nr. 6 BetrVG). Betriebsvereinbarung [prüfen lassen].
3. Zugriffsrechte nach dem Prinzip „so wenig wie nötig“: Mitarbeiter und Leser sehen weder Inbox noch Mail noch Berichte; nur zugewiesene Konten.
4. Löschung: Beim Ausscheiden Konto sperren (meldet alle Geräte sofort ab); Protokolleinträge bleiben bis zu 12 Monate.
5. Auskunft und Löschung für Teammitglieder: Auf Verlangen aus Team-Seite und Protokoll zusammenstellen [Ablauf beschreiben].
6. Private Nutzung: Konten und Postfächer sind betrieblich; keine private Nutzung vorsehen oder ausdrücklich regeln [Anwalt].

## 4. Hinweise für den Betrieb
- Handy-Zugriff nur mit eigenem Passwort pro Mitglied über das private Netz; Gerät sperren und bei Verlust das Mitglied in der Team-Seite sperren.
- Teammitglieder arbeiten teils mit **Daten Dritter** (Kontakte): Verpflichtung auf Vertraulichkeit/Datengeheimnis schriftlich [Vorlage].
- Das Handy der Mitglieder bekommt Push-Meldungen über den Push-Dienst des Geräts (Google/Apple). Die Meldung zeigt Absendername und Nachrichtenvorschau; das Handy daher mit Bildschirmsperre schützen; Meldungen lassen sich derzeit nicht je Kanal abschalten (nur Push insgesamt per Abmeldung) [Anwalt/Produkt: Vorschau abschaltbar machen].

## 5. Offene Fragen für den Anwalt
1. Reicht der Hinweistext in der Einladung oder braucht es eine eigene Datenschutzinformation für Beschäftigte?
2. Ist das 12-Monats-Protokoll verhältnismäßig? Kürzere Frist wählen?
3. Betriebsrat/Betriebsvereinbarung: wann nötig, Musterklauseln?
4. Freie Mitarbeiter und Auftragnehmer als „Teammitglieder“: andere Rechtsgrundlage (Art. 6 Abs. 1 lit. b/f)?
