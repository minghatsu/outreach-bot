# Auftragsverarbeitungsvertrag nach Art. 28 DSGVO (ENTWURF)

> **ENTWURF, keine Rechtsberatung.** Vor jeder Nutzung oder Veröffentlichung prüft ein Fachanwalt (IT-/Datenschutzrecht). Platzhalter in [eckigen Klammern] sind auszufüllen. Stand: 2.12.2026.

**Nur nötig bei gehostetem Betrieb**, also wenn wir Kontaktdaten des Kunden auf unseren Servern verarbeiten. Bei rein lokaler Installation entfällt der AVV in der Regel, weil wir keinen Zugriff auf die Daten haben (Anwalt bestätigen lassen).

Zwischen [Kunde] (**Verantwortlicher**) und [Anbieter] (**Auftragsverarbeiter**).

## 1. Gegenstand und Dauer
Bereitstellung der Outreach-Software als gehosteter Dienst. Laufzeit wie Hauptvertrag.

## 2. Art und Zweck, Datenarten, Betroffene
- Zweck: Verwaltung von Kontakten und Notizen, Versand von Nachrichten/E-Mails (auch zeitversetzt), Inbox, Terminplanung, Kontaktpflege (Profildaten aktualisieren), Sperrlisten, Berichte, Weitergabe an vom Kunden eingerichtete Webhooks/HubSpot/Zapier
- Daten: Name, berufliche Kontaktdaten, LinkedIn-Profil-URL, Position, Firma, Ort, Nachrichtenverläufe, Notizen, Termine, Tags, Sperrlisteneinträge (Personen, Firmen, Domains, Stichwörter), Abmeldungen, Zustell- und Aktionsprotokolle, Diagnoseangaben ohne Inhalte
- Betroffene: Geschäftskontakte und Interessenten des Kunden, Beschäftigte des Kunden (Nutzerkonten, Aktivitätsprotokoll; siehe [beschaeftigtendatenschutz.md](beschaeftigtendatenschutz.md))

## 3. Pflichten des Auftragsverarbeiters
1. Verarbeitung nur auf dokumentierte Weisung (Art. 28 Abs. 3 lit. a)
2. Vertraulichkeitsverpflichtung der Mitarbeiter
3. Technisch-organisatorische Maßnahmen (Anlage 1): Verschlüsselung, Zugriffskontrolle, Backups, Protokollierung [konkretisieren]
4. Unterauftragsverarbeiter nur mit Genehmigung; aktuelle Liste in Anlage 2
5. Unterstützung bei Betroffenenanfragen, Sicherheit, Meldungen und Folgenabschätzung
6. Meldung von Datenpannen unverzüglich, spätestens [24/48] Stunden
7. Rückgabe (Export als CSV/JSON) und Löschung nach Vertragsende innerhalb [30] Tagen; Sicherungen (Standard 14 Stück) werden danach nicht weiter aufbewahrt, spätestens nach Ablauf von [30] Tagen ersetzt
8. Löschfristen im Betrieb nach Weisung des Kunden: automatische Löschung inaktiver Kontakte (Standard aus, Frist wählbar), Zustellprotokoll 30 Tage, Fehlerliste 60 Tage, Aktivitätsprotokoll 12 Monate (Löschnachweise bleiben)
9. Nachweise und Kontrollen (Audits) im angemessenen Rahmen

## 4. Pflichten des Verantwortlichen
Rechtmäßigkeit der Erhebung und der Ansprache (Art. 6, 14 DSGVO, § 7 UWG), Weisungen in Textform, Einhaltung der Nutzungsbedingungen der genutzten Plattformen. **Der Kunde trägt das Risiko von Kontosperren bei LinkedIn.** Richtet der Kunde Webhooks, Zapier oder HubSpot ein, bestimmt er selbst den Empfänger; dieser ist **kein** Unterauftragsverarbeiter des Anbieters, sondern Auftragsverarbeiter oder Empfänger des Kunden. Der Kunde schließt dafür eigene Verträge.

## 5. Haftung
Nach Art. 82 DSGVO; vertragliche Begrenzung: [Anwalt].

## Anlage 1: Technisch-organisatorische Maßnahmen (Vorschlag aus dem Stand der Software, Betriebsteil [konkretisieren])
- **Zugang:** Passwort-Anmeldung (scrypt), Sitzung per Cookie `__Host-`, HttpOnly, Secure, SameSite=Strict, Sperre nach 5 Fehlversuchen (15 Minuten); Einladung nur per Einmal-Link (7 Tage). Rollen Inhaber, Verwalter, Mitarbeiter, Leser; Sperre oder Rollenwechsel meldet alle Geräte ab.
- **Zugriff:** Daten strikt je LinkedIn-Konto getrennt; Mitarbeiter und Leser sehen weder Inbox noch Mail noch Berichte.
- **Weitergabe:** Server lauscht nur lokal; Handy-Zugriff nur über privates Netz (Tailscale); Windows-Update nur von der eigenen Release-Adresse mit SHA-256-Prüfung (die Prüfsumme liegt im selben Release, sie schützt vor Übertragungsfehlern, nicht vor einem gekaperten GitHub-Konto); Android-Update ohne eigene Prüfsumme, Schutz durch die Signatur; Windows-Installer nicht mit Zertifikat signiert; API-Schlüssel werden der Oberfläche nie zurückgegeben.
- **Eingabe/Nachvollziehbarkeit:** Aktivitätsprotokoll (wer, wann, was) ohne Kontaktnamen, 12 Monate; Löschnachweise dauerhaft.
- **Verfügbarkeit:** automatische Sicherungen (Standard 14), Sicherung vor jedem Update, Rückfall auf letzte funktionierende Version.
- **Trennung/Löschung:** Kontakt löschen entfernt Unterhaltungen, Termine, Protokoll, KI-Notizen, Webhook-Kopien; Sperrliste bleibt bewusst.
- **Bekannte Einschränkung:** Passwörter/Schlüssel liegen unverschlüsselt in der lokalen Datenbank, Sicherungen ebenso (Schutz: Gerätesperre/BitLocker). Bei gehostetem Betrieb vor Vertragsschluss nachbessern [Anwalt/Sicherheit].
- **Diagnose:** Diagnose-Datei ohne Namen, Adressen, Schlüssel und Nachrichtentexte; Weitergabe nur durch den Kunden.

## Anlage 2: Unterauftragsverarbeiter
[Hoster], [Zahlungsdienst], [E-Mail-Versand], [KI-Anbieter, falls aktiviert], [Tailscale, falls vom Anbieter bereitgestellt]. Vom Kunden selbst eingerichtete Ziele (Webhook, Zapier, HubSpot, E-Mail-Postfach, LinkedIn) gehören nicht hierher (siehe Abschnitt 4).
