/** Voreinstellungen für gängige Anbieter, damit nur Adresse und Passwort nötig sind. */
export interface Provider {
  id: string;
  label: string;
  smtpHost: string;
  smtpPort: number;
  imapHost: string;
  imapPort: number;
  /** Domains, an denen der Anbieter aus der Adresse erkannt wird */
  domains: string[];
  /** Kurzer Hinweis zum Passwort */
  hint: string;
}

export const PROVIDERS: Provider[] = [
  { id: "ionos", label: "IONOS", smtpHost: "smtp.ionos.de", smtpPort: 587, imapHost: "imap.ionos.de", imapPort: 993, domains: ["ionos.de", "ionos.com", "1und1.de", "online.de"],
    hint: "Das Passwort des Postfachs aus dem IONOS-Kundenbereich." },
  { id: "gmail", label: "Gmail / Google Workspace", smtpHost: "smtp.gmail.com", smtpPort: 587, imapHost: "imap.gmail.com", imapPort: 993, domains: ["gmail.com", "googlemail.com"],
    hint: "Kein normales Passwort: In deinem Google-Konto unter Sicherheit die 2-Schritt-Bestätigung einschalten und ein „App-Passwort“ erzeugen." },
  { id: "outlook", label: "Outlook / Microsoft 365", smtpHost: "smtp.office365.com", smtpPort: 587, imapHost: "outlook.office365.com", imapPort: 993, domains: ["outlook.com", "outlook.de", "hotmail.com", "hotmail.de", "live.com", "live.de", "office365.com"],
    hint: "Meist ein App-Passwort nötig. Bei Firmenkonten muss der Administrator IMAP und SMTP-Anmeldung erlauben." },
  { id: "gmx", label: "GMX", smtpHost: "mail.gmx.net", smtpPort: 587, imapHost: "imap.gmx.net", imapPort: 993, domains: ["gmx.de", "gmx.net", "gmx.at", "gmx.ch"],
    hint: "GMX verlangt ein eigenes App-Passwort: In GMX unter Einstellungen > Sicherheit > App-Passwörter eines für „Outreach-Bot“ erstellen und hier eintragen (nicht das normale Passwort). Außerdem unter POP3/IMAP den Zugriff erlauben." },
  { id: "webde", label: "WEB.DE", smtpHost: "smtp.web.de", smtpPort: 587, imapHost: "imap.web.de", imapPort: 993, domains: ["web.de"],
    hint: "WEB.DE verlangt ein eigenes App-Passwort: In WEB.DE unter Einstellungen > Sicherheit > App-Passwörter eines für „Outreach-Bot“ erstellen und hier eintragen. Außerdem unter POP3/IMAP den Zugriff erlauben." },
  { id: "strato", label: "STRATO", smtpHost: "smtp.strato.de", smtpPort: 587, imapHost: "imap.strato.de", imapPort: 993, domains: ["strato.de"],
    hint: "Das Passwort des Postfachs aus dem STRATO-Kundenbereich." },
  { id: "yahoo", label: "Yahoo", smtpHost: "smtp.mail.yahoo.com", smtpPort: 587, imapHost: "imap.mail.yahoo.com", imapPort: 993, domains: ["yahoo.com", "yahoo.de"],
    hint: "Ein App-Passwort aus den Kontosicherheits-Einstellungen von Yahoo." },
  { id: "icloud", label: "iCloud", smtpHost: "smtp.mail.me.com", smtpPort: 587, imapHost: "imap.mail.me.com", imapPort: 993, domains: ["icloud.com", "me.com", "mac.com"],
    hint: "Ein App-spezifisches Passwort von appleid.apple.com." },
  { id: "custom", label: "Anderer Anbieter (Server selbst eintragen)", smtpHost: "", smtpPort: 587, imapHost: "", imapPort: 993, domains: [],
    hint: "Server-Adressen und Ports stehen in den Hilfeseiten deines Anbieters unter „IMAP“ und „SMTP“." },
];

export const providerById = (id: string) => PROVIDERS.find((p) => p.id === id);

/** Erkennt den Anbieter an der Domain der Adresse; unbekannte Domains (eigene Firmen-Domain) gelten als IONOS. */
export function guessProvider(email: string): Provider {
  const domain = email.split("@")[1]?.trim().toLowerCase() ?? "";
  return PROVIDERS.find((p) => p.domains.includes(domain)) ?? PROVIDERS[0];
}
