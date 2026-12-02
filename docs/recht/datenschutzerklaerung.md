# Datenschutzerklärung (ENTWURF)

> **ENTWURF, keine Rechtsberatung.** Vor jeder Nutzung oder Veröffentlichung prüft ein Fachanwalt (IT-/Datenschutzrecht). Platzhalter in [eckigen Klammern] sind auszufüllen. Stand: 2.12.2026.

## 1. Verantwortlicher
[Name/Firma], [Anschrift], E-Mail [Adresse], Telefon [Nummer]. Datenschutzbeauftragter: [falls vorhanden, sonst streichen].

## 2. Grundsatz: lokale Verarbeitung
Die Software läuft auf dem Rechner des Nutzers. Kontakte, Nachrichten, Kampagnen und Zugangsdaten werden in einer lokalen Datenbank auf dem Gerät des Nutzers gespeichert und **nicht** an uns übertragen. [Bei gehostetem Betrieb: Abschnitt 6 und AVV beachten.]

### 2a. Welche Daten die Software auf dem Gerät des Nutzers verarbeitet
Alle Punkte liegen lokal beim Nutzer (Datenbank, Sicherungsordner, Browser-Profil je LinkedIn-Konto). Wir erhalten davon nichts. Die Tabelle ist die Grundlage für die Informationen, die der Nutzer seinen Kontakten schuldet (Abschnitt 8).

| Funktion | Daten | Zweck | Speicherdauer |
|---|---|---|---|
| Kontakte, Import (CSV, Waalaxy-Export, Chrome-Erweiterung) | Name, Firma, Position, Ort, LinkedIn-Adresse, E-Mail, Listen/Tags | Ansprache vorbereiten | bis Löschung, optional automatische Frist (Abschnitt 9) |
| Notizen | Freitext des Nutzers zu einer Person | Gesprächsvorbereitung | wie der Kontakt |
| Kontaktpflege / Profilbesuche | Profildaten (Position, Firma, Ort) werden nach Annahme einer Einladung (innerhalb der folgenden 60 Tage) vom öffentlich sichtbaren LinkedIn-Profil gelesen; Status „geantwortet“/„Interessiert“; Markierung „veraltet“ (nur markiert, nie automatisch gelöscht) | Daten aktuell halten | wie der Kontakt; je Konto abschaltbar |
| Kampagnen, zeitversetztes Senden | Nachrichtentexte, Sendezeitpunkt, Sendestatus | Versand zum gewählten Zeitpunkt | Aufträge bleiben bis zum Versand in der Datenbank; fertige Mail-Aufträge werden nach 30 Tagen entfernt |
| Inbox, Mail-Programm | LinkedIn-Unterhaltungen, Mails (Eingang/Gesendet), Anhänge im Mailpostfach | Antworten verwalten | wie der Kontakt; Mails bleiben zusätzlich im Postfach beim Mail-Anbieter |
| Kalender | Termine, Meeting-Link, Teilnehmername | Termine verwalten | wie der Kontakt |
| Sperrlisten, Abmeldungen | Personen, Firmen, Domains, Stichwörter; abgemeldete E-Mail-Adressen | Nicht erneut anschreiben | dauerhaft, nur das Nötige (Art. 17 Abs. 3 DSGVO) |
| Berichte (PDF/CSV), Kontakt-Export | Zahlen je Konto/Kampagne; Kontaktlisten | Auswertung, Auskunft | Datei liegt dort, wo der Nutzer sie speichert; nichts wird automatisch gesendet |
| Webhooks, Zapier, HubSpot | Ereignis mit Name, Firma, Position, LinkedIn-Adresse, E-Mail, Kampagnenname; bei HubSpot Kontakt (E-Mail, Vor-/Nachname, Firma, Position) und Notiz | Weitergabe an Systeme, die der Nutzer selbst einrichtet | Zustellprotokoll lokal 30 Tage |
| Diagnose („Probleme“) | Klartext-Fehlerliste, Version, Zahlen; ohne Namen, Adressen, Passwörter, Schlüssel, Nachrichtentexte | Fehlersuche | Fehlerliste 60 Tage bzw. 500 Einträge; Diagnose-Datei nur, wenn der Nutzer sie speichert und selbst weitergibt |
| Aktivitätsprotokoll (Team) | Wer, wann, was (Anmeldung, Export, Löschung, Import, Pause); keine Kontaktnamen | Nachvollziehbarkeit, Sicherheit | 12 Monate; Löschnachweise bleiben |
| Sicherungen | Kopie der Datenbank und der Einstellungen (enthält alle Daten oben) | Wiederherstellung | die letzten 14 (Einstellung 3 bis 60), vor jedem Update zusätzlich eine Kopie |
| Handy-App, Push | Anmeldung per Name/Passwort über das private Netz (Tailscale); Push-Meldungen über den Push-Dienst des Geräts (Google/Apple/Mozilla/Microsoft) | Nutzung vom Handy | Push-Abo bis zur Abmeldung |

## 3. Verarbeitung auf unserer Website / beim Kauf
| Zweck | Daten | Rechtsgrundlage |
|---|---|---|
| Vertragsabwicklung, Abrechnung | Name, Anschrift, E-Mail, Zahlungsdaten | Art. 6 Abs. 1 lit. b, c DSGVO |
| Support | E-Mail, Nachrichteninhalt | Art. 6 Abs. 1 lit. b, f DSGVO |
| Lizenzprüfung, Updates | Lizenzschlüssel, App-Version, IP-Adresse (kurz, Server-Logs) | Art. 6 Abs. 1 lit. b, f DSGVO |
| Server-Logfiles Website | IP, Zeitpunkt, aufgerufene Seite | Art. 6 Abs. 1 lit. f DSGVO (Sicherheit) |

Speicherdauer: Vertragsdaten gemäß gesetzlichen Aufbewahrungsfristen (§ 147 AO, § 257 HGB: bis zu 10 Jahre); Logs [7 Tage, Wert prüfen].

## 4. Empfänger und Drittanbieter
Hosting [Anbieter, Standort], Zahlungsdienstleister [Anbieter], E-Mail-Versand [Anbieter]. Mit allen besteht ein Auftragsverarbeitungsvertrag. Drittlandübermittlungen nur mit Garantien (Art. 44 ff. DSGVO, z. B. Standardvertragsklauseln) [prüfen].

## 5. Dienste, die der Nutzer selbst in der Software aktiviert
Diese Dienste verarbeitet der Nutzer in **eigener Verantwortung**; wir sind nicht Vertragspartner:
- LinkedIn (Microsoft/LinkedIn Ireland): Anmeldung und Aktionen im Browser des Nutzers
- E-Mail-Postfächer (z. B. IONOS, GMX)
- E-Mail-Finder (Dropcontact, Hunter), KI-Assistent (Anthropic API): Es werden nur die zum Zweck nötigen Daten an den jeweils vom Nutzer eingetragenen Schlüssel/Dienst gesendet.
- Webhooks, Zapier, Make, n8n, HubSpot: Der Nutzer trägt Zieladresse bzw. HubSpot-Token selbst ein; ab dann gehen Kontaktdaten (Abschnitt 2a) an dieses Ziel. Für Empfänger und Drittlandübermittlung ist der Nutzer verantwortlich (HubSpot, Zapier u. a. sitzen teils außerhalb der EU; Standardvertragsklauseln des jeweiligen Anbieters prüfen).
- Push-Benachrichtigungen: laufen über den Push-Dienst des Geräts (Google, Apple, Mozilla, Microsoft); die Meldungen enthalten den **Namen des Absenders und eine Vorschau der Nachricht** (Titel „Name · LinkedIn/E-Mail“). Diese Inhalte laufen also über Google/Apple/Mozilla/Microsoft [Inhalt kürzen oder abschaltbar machen, Anwalt]. Windows-Meldungen auf dem Rechner bleiben lokal.
- Tailscale (privates Netz für den Handy-Zugriff): Verbindungsdaten beim Anbieter Tailscale [Anbieter prüfen].

## 6. [Nur bei gehostetem Betrieb] Verarbeitung für Kunden
Wir verarbeiten Kontaktdaten der Kunden als Auftragsverarbeiter nach Weisung (siehe AVV).

## 6a. Nutzer mit Team und mehreren Konten
Wer weitere Personen einlädt, macht sie zu Beschäftigten bzw. Mitarbeitern im Sinne von Art. 88 DSGVO, § 26 BDSG. Für diese gilt zusätzlich der Entwurf [beschaeftigtendatenschutz.md](beschaeftigtendatenschutz.md).

## 7. Ihre Rechte
Auskunft (Art. 15), Berichtigung (16), Löschung (17), Einschränkung (18), Übertragbarkeit (20), Widerspruch (21), Widerruf einer Einwilligung (7 Abs. 3). Beschwerde bei einer Aufsichtsbehörde (Art. 77), z. B. [zuständige Landesbehörde].

## 8. Pflichten des Nutzers gegenüber seinen Kontakten (Hinweis, kein Teil der Erklärung)
Wer mit der Software Dritte anschreibt, ist selbst Verantwortlicher: Informationspflicht nach Art. 14 DSGVO gegenüber angeschriebenen Personen, berechtigtes Interesse (Art. 6 Abs. 1 lit. f) bzw. Einwilligung bei E-Mail-Werbung (§ 7 UWG), Abmeldelink und Sperrliste. Die Software bietet dafür Abmelden, Sperrlisten (Person, Firma, Domain, Stichwort), „Nicht kontaktieren“, Auskunft („Daten exportieren“) und Löschen je Kontakt. Wer Kontaktpflege (Profilbesuche) oder Webhooks/HubSpot einschaltet, muss auch diese Verarbeitung in seiner Information nach Art. 14 nennen. Vorlage für einen Art.-14-Hinweis: [Anwalt erstellen lassen].

## 9. Aufbewahrung und Löschung
Siehe [loeschkonzept.md](loeschkonzept.md): automatische Löschung nicht aktivierter Kontakte nach gewählter Frist (Standard: aus), Zustellprotokoll 30 Tage, Fehlerliste 60 Tage, Aktivitätsprotokoll 12 Monate, Sicherungen 14 Stück. In Sicherungen bleiben gelöschte Daten, bis die Sicherung ersetzt wird.

## 10. Offene Punkte für den Anwalt
1. Rechtsgrundlage und Transparenz für das Lesen öffentlicher LinkedIn-Profile (Kontaktpflege): Art. 6 Abs. 1 lit. f, Art. 14, LinkedIn-Bedingungen.
2. Weitergabe an HubSpot/Zapier: Wer ist Verantwortlicher, Drittlandübermittlung, Hinweis in der Oberfläche ausreichend?
3. Push-Meldungen mit Namen und Nachrichtenvorschau über Google/Apple: Inhalt kürzen oder abschaltbar machen? (Das ist Stand des Codes, nicht mehr nur eine Annahme.)
