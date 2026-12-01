# Sicherheits- und Datenschutzprüfung (Stand 1.12.2026)

Geprüft: Zugangsdaten und Schlüssel, Server-Zugriff (auch Tailscale), Update-Wege, Chrome-Erweiterung, Backups, Kontaktdaten (Löschen, Export, Speicherdauer), Abhängigkeiten.

## Behoben in diesem Durchlauf
| Fund | Schwere | Lösung |
|---|---|---|
| `nodemailer` 6.10.1 mit mehreren bekannten Lücken (u. a. falsche Empfänger-Domain, SMTP-Befehlseinschleusung) | hoch | Aktualisiert auf 10.6.2, `npm audit` meldet 0 Lücken, alle 206 Tests grün |
| „Kontakt löschen“ ließ Unterhaltungen, Nachrichten, Termine und das Aktionsprotokoll stehen (nur Verknüpfung gelöst) | mittel (DSGVO Art. 17) | Neues `src/privacy.ts`: Löschen entfernt alles zum Kontakt; Sperrliste und Versandkennungen bleiben bewusst (Abmeldungen dürfen nie verloren gehen) |
| Kein Export der Daten zu einem Kontakt | mittel (Art. 15/20) | Neu: „Daten exportieren“ im Kontakt-Panel, `GET /api/contacts/:id/export` liefert JSON |

## Geprüft und in Ordnung
- Server lauscht nur auf 127.0.0.1; Fernzugriff nur über eigenen Port und Tailscale, Login mit scrypt-Passwort, Cookie `__Host-`, HttpOnly, Secure, SameSite=Strict, Sitzungen als Hash gespeichert, Fehlversuch-Sperre, Origin-Pflicht gegen Fremdseiten-Anfragen.
- Rollenprüfung nur über Erlaubnisliste, Pfad wird vor der Prüfung vereinheitlicht (kein Umgehen per Groß-/Kleinschreibung).
- Chrome-Erweiterung: nur lokaler Port, fester Erweiterungs-Origin, Kopplungs-Token (zeitkonstanter Vergleich), kleinste nötige Rechte (nur LinkedIn und localhost).
- Windows-Update: Prüfsumme (SHA-256) wird vor der Installation geprüft, Download nur von der eigenen Repo-Adresse, keine Rückstufung auf ältere Version.
- Android: `allowBackup=false`, kein Klartext-Verkehr.
- API-Schlüssel werden der Oberfläche nie zurückgegeben (nur „gesetzt/nicht gesetzt“).

## Bewusst akzeptiert / Hinweise
1. **Passwörter und Schlüssel liegen unverschlüsselt in `data/outreach.db`** (E-Mail-Passwörter, KI-Schlüssel, Webhook-Geheimnisse), genau wie in der `.env`. Schutz: Windows-Konto mit BitLocker. Eine zusätzliche Verschlüsselung ohne Windows-eigene Schlüsselverwaltung brächte wenig.
2. **Sicherungen enthalten dieselben Daten** (inkl. LinkedIn-Sitzung) und gehen bei Wahl eines zweiten Ordners (NAS) unverschlüsselt dorthin. Empfehlung: nur auf ein Laufwerk legen, das nur Sascha lesen kann.
3. **Android-Update ohne eigene Prüfsumme.** Android lässt ein Update nur zu, wenn es mit demselben Schlüssel signiert ist; das ist der eigentliche Schutz. Eine zusätzliche Prüfsumme bräuchte eine Änderung am Workflow (`.github/workflows`), die weiterhin Saschas Bestätigung erfordert. Vorschlag für später.
4. **Windows-Installer nicht mit Zertifikat signiert** (kostet Geld, daher nicht umgesetzt). Die Prüfsumme liegt im selben GitHub-Release; sie schützt vor Übertragungsfehlern, nicht vor einem gekaperten GitHub-Konto. GitHub-Konto mit Zwei-Faktor-Anmeldung schützen.
5. **Fehlversuch-Sperre ist global** (5 Fehler = 15 Minuten gesperrt). Ein Fremder im Tailnet könnte den Zugang kurz blockieren, aber nicht hineinkommen. Tailnet-Geräte klein halten.
6. **Webhook-Adressen** dürfen auch auf interne Adressen zeigen. Nur der Inhaber und Verwalter können sie setzen.
7. **Keine automatische Löschfrist.** Daten bleiben, bis man sie löscht. Entwurf eines Löschkonzepts: [docs/recht/loeschkonzept.md](recht/loeschkonzept.md).
