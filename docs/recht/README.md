# Recht: Entwürfe (Abteilung Recht)

> **ENTWURF, keine Rechtsberatung.** Vor jeder Nutzung oder Veröffentlichung prüft ein Fachanwalt (IT-/Datenschutzrecht). Platzhalter in [eckigen Klammern] sind auszufüllen. Stand: 2.12.2026.

Nichts davon ist veröffentlicht oder an Dritte gesendet. Die Entwürfe gelten für den Fall, dass das Tool später nicht nur selbst genutzt wird.

| Datei | Inhalt |
|---|---|
| [datenschutzerklaerung.md](datenschutzerklaerung.md) | Datenschutzerklärung (Website/App, Art. 13/14 DSGVO) |
| [avv.md](avv.md) | Auftragsverarbeitungsvertrag (Art. 28 DSGVO), falls Kunden das Tool als gehostete Lösung nutzen |
| [agb-lizenz.md](agb-lizenz.md) | AGB und Software-Lizenzvertrag |
| [beschaeftigtendatenschutz.md](beschaeftigtendatenschutz.md) | Team und Konten: Beschäftigtendaten, Protokoll, Betriebsrat (§ 26 BDSG) |
| [loeschkonzept.md](loeschkonzept.md) | Fristen und Betroffenenrechte im Programm |
| [impressum.md](impressum.md) | Impressum (§ 5 DDG) |
| [linkedin-risiken.md](linkedin-risiken.md) | Einschätzung LinkedIn-Nutzungsbedingungen und weitere Risiken |

## Gegenlesen durch die Leitung (Checkliste)
- [x] Alle Texte als Entwurf markiert, Platzhalter sichtbar
- [x] Keine erfundenen Firmendaten, Fristen oder Preise
- [x] Rollen klar: Kunde = Verantwortlicher für seine Kontakte, Anbieter = Auftragsverarbeiter (nur bei gehostetem Betrieb)
- [ ] Fachanwalt: Wirksamkeit, Haftungsbegrenzung, LinkedIn-Risiko, Werbe-Mails (UWG § 7)

## Offene Fragen für den Anwalt
1. Bleibt es bei lokaler Installation beim Kunden (dann meist kein AVV nötig, Anbieter sieht keine Kontaktdaten) oder wird gehostet?
2. Darf das Produkt beworben werden, obwohl es gegen LinkedIn-Bedingungen verstoßen kann? (Haftung, Aufklärungspflicht, UWG)
3. Kaltakquise per E-Mail: Einwilligung/Double-Opt-in nach § 7 UWG, B2B-Besonderheiten.
4. Art der Rechtsform und Impressumspflichten des Anbieters.

## Funktionsmatrix: wo steht welche Funktion mit Datenbezug (Stand 2.12.2026, Runden 4 bis 6)
| Funktion | Datenschutzerklärung | AVV | Löschkonzept | Beschäftigte |
|---|---|---|---|---|
| Notizen, Kontakte, Import-Assistent (Rückgängig) | 2a | 2, Anl. 1 | ja | |
| Sperrlisten (Person, Firma, Domain, Stichwort), Abmeldungen | 2a, 8 | 2 | ja (dauerhaft) | |
| Kontaktpflege, Profilbesuche, „veraltet“-Markierung | 2a, 8, 10 | 2 | ja | |
| Zeitversetztes Senden | 2a | 2 | ja | |
| Berichte (PDF/CSV), Kontakt-Export | 2a | 2 | ja | |
| Diagnose / Probleme | 2a | Anl. 1 | ja (60 Tage) | |
| Webhooks, Zapier, HubSpot | 2a, 5, 10 | 4, Anl. 2 | ja (30 Tage) | |
| Löschfristen (automatisch), Auskunft, Löschen | 7, 9 | 3 | ja | |
| Sicherungen (14), Update-Sicherung | 2a, 9 | Anl. 1 | ja | |
| Konten, Team, Rollen, Aktivitätsprotokoll | 6a | 2, Anl. 1 | ja (12 Monate) | ja |
| Handy-App, Push, Tailscale | 2a, 5 | Anl. 1, 2 | | ja |
