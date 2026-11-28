import type { Contact } from "./types.ts";

/**
 * Ersetzt Platzhalter wie {{Vorname}}, {{Nachname}}, {{Firma}}, {{Position}}.
 * Unterstützt auch {Hallo|Hi|Guten Tag}, damit nicht jede Nachricht gleich aussieht.
 */
export function render(template: string, c: Contact, rand: () => number = Math.random): string {
  const vars: Record<string, string> = {
    vorname: c.first_name,
    nachname: c.last_name,
    firma: c.company,
    position: c.position,
    firstname: c.first_name,
    lastname: c.last_name,
    company: c.company,
  };
  return template
    .replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => vars[k.toLowerCase()] ?? "")
    .replace(/\{([^{}]*\|[^{}]*)\}/g, (_, opts: string) => {
      const parts = opts.split("|");
      return parts[Math.floor(rand() * parts.length)];
    })
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}
