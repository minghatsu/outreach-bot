# Löschkonzept (ENTWURF, keine Rechtsberatung)

> **ENTWURF, keine Rechtsberatung.** Vor Nutzung durch einen Fachanwalt prüfen lassen. Stand: 2.12.2026. Nichts davon ist veröffentlicht.

## Was gespeichert wird
Kontaktdaten (Name, Firma, Position, LinkedIn-Adresse, E-Mail), Unterhaltungen und Nachrichten, Termine, Notizen, Aktionsprotokoll, KI-Notizen, Sperrliste, Profildaten aus der Kontaktpflege, geplante Nachrichten, Zustellprotokoll der Webhooks, Postausgang, Fehlerliste, Importprotokoll, Aktivitätsprotokoll, Sicherungen.

## Vorschlag für Fristen (vom Anwalt zu bestätigen)
| Daten | Vorschlag |
|---|---|
| Kontakte ohne Antwort und ohne Geschäftsbeziehung | Löschen nach [12] Monaten Inaktivität |
| Unterhaltungen mit Interessenten/Kunden | Solange Beziehung besteht, danach nach [3] Jahren (Verjährung) bzw. gesetzliche Aufbewahrung für Geschäftsbriefe [6] Jahre |
| Aktionsliste (Kampagnenaktionen je Kontakt) | [12] Monate (Vorschlag, automatische Kürzung noch nicht umgesetzt; beim Löschen des Kontakts sofort entfernt) |
| Sperrliste (Abmeldungen) | Dauerhaft, nur die Adresse (Art. 17 Abs. 3 DSGVO, Nachweis und Schutz vor erneutem Anschreiben) |
| Webhook-/HubSpot-Zustellprotokoll (Kopie der Nutzdaten) | 30 Tage (umgesetzt); beim Löschen des Kontakts sofort |
| Fertige Mail-Aufträge im Postausgang (.eml) | 30 Tage (umgesetzt) |
| Fehlerliste „Probleme“ | 60 Tage oder 500 Einträge (umgesetzt); löschbar per Knopf. Diagnose-Datei: liegt nur dort, wo der Nutzer sie speichert |
| Importprotokoll (für „Rückgängig“) | letzte 20 Importe |
| Aktivitätsprotokoll Team | 12 Monate (umgesetzt), Löschnachweise bleiben |
| Geplante Nachrichten (zeitversetzt) | bis Versand oder Abbruch; beim Löschen des Kontakts entfernt |
| Kontaktpflege-Markierung „veraltet“ | nur Markierung, löscht nichts; Löschung nur über die automatische Frist oder von Hand |
| Sicherungen | Älteste werden automatisch ersetzt (Standard 14 Stück) |

## Betroffenenrechte im Programm
- Auskunft/Übertragbarkeit: Kontakt öffnen, „Daten exportieren“ (JSON).
- Löschung: Kontakt öffnen, „Löschen“ entfernt Kontakt, Unterhaltungen, Termine, Protokoll, KI-Notizen. Die Sperrliste bleibt.
- Löschen in Sicherungen: Alte Sicherungen enthalten die Daten bis zu ihrem Ersatz (Standard 14 Stück, wählbar 3 bis 60); bei Löschwunsch die Ersetzungsfrist nennen. Daten, die an Webhooks, Zapier oder HubSpot gingen, löscht der Nutzer im Zielsystem selbst; die Software kann sie dort nicht entfernen.
- Team: Beim Entfernen eines Mitglieds bleiben dessen Protokolleinträge bis zu 12 Monaten (Nachvollziehbarkeit), danach werden sie gekürzt.

## Offen (Umsetzung erst nach Abstimmung)
- Anwalt prüft die Fristen (6 bis 36 Monate wählbar).

## Automatische Löschung (umgesetzt, Standard: aus)
Einstellungen > Datenschutz. Nach der gewählten Frist ohne Aktivität werden Kontakte gelöscht, bei denen nie etwas zurückkam. Ausgenommen: Antwort (LinkedIn oder Mail), Termin, laufende Kampagne, Sperrliste. Maximal 200 pro Lauf, Läufe alle 6 Stunden. Vor dem Einschalten zeigt das Programm, wie viele sofort fällig wären. Jede Löschung steht im Protokoll (Nummer, Zeit, wer), ohne Namen; Löschnachweise bleiben erhalten.
