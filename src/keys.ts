/**
 * Zugangsschlüssel (KI, E-Mail-Finder), die man in den Einstellungen einträgt statt in der .env-Datei.
 * Sie liegen in der lokalen Datenbank und werden sofort in process.env übernommen, ein Neustart ist nicht nötig.
 * Ein Wert aus der .env bleibt gültig, solange in den Einstellungen nichts eingetragen ist.
 */
import { getSetting, setSetting } from "./db.ts";

export const KEY_NAMES = ["ANTHROPIC_API_KEY", "HUNTER_API_KEY", "DROPCONTACT_API_KEY"] as const;
export type KeyName = (typeof KEY_NAMES)[number];

const fromEnvFile: Partial<Record<KeyName, string>> = {};
for (const n of KEY_NAMES) if (process.env[n]) fromEnvFile[n] = process.env[n];

function stored(): Partial<Record<KeyName, string>> {
  return getSetting<Partial<Record<KeyName, string>>>("apiKeys", {});
}

export function applyStoredKeys(): void {
  const s = stored();
  for (const n of KEY_NAMES) {
    if (s[n]) process.env[n] = s[n];
    else if (fromEnvFile[n]) process.env[n] = fromEnvFile[n];
    else delete process.env[n];
  }
}

/** Nur ob ein Schlüssel vorhanden ist, nie der Schlüssel selbst. */
export function keyStatus(): Record<KeyName, { set: boolean; source: "settings" | "env" | null }> {
  const s = stored();
  const out = {} as Record<KeyName, { set: boolean; source: "settings" | "env" | null }>;
  for (const n of KEY_NAMES) out[n] = { set: !!(s[n] || fromEnvFile[n]), source: s[n] ? "settings" : fromEnvFile[n] ? "env" : null };
  return out;
}

/** Leerer Text entfernt den gespeicherten Schlüssel, nicht genannte Schlüssel bleiben unverändert. */
export function saveKeys(input: Record<string, unknown>): ReturnType<typeof keyStatus> {
  const s = stored();
  for (const n of KEY_NAMES) {
    if (!(n in input)) continue;
    const v = String(input[n] ?? "").trim();
    if (v.length > 300 || /\s/.test(v)) throw new Error("Der Schlüssel enthält Leerzeichen oder ist zu lang. Bitte kopiere ihn noch einmal ohne Leerzeichen.");
    if (v) s[n] = v;
    else delete s[n];
  }
  setSetting("apiKeys", s);
  applyStoredKeys();
  return keyStatus();
}
