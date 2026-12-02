/** Kleiner CSV-Parser (Komma oder Semikolon, Anführungszeichen) für Kontaktimporte. */
export function parseCsv(text: string): Record<string, string>[] {
  text = text.replace(/^﻿/, "");
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  // Trennzeichen mit den meisten Treffern in der Kopfzeile (Excel speichert oft mit Semikolon oder Tab)
  const count = (ch: string) => firstLine.split(ch).length - 1;
  const delim = [";", "\t", ","].reduce((best, ch) => (count(ch) > count(best) ? ch : best), ",");

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);

  const [header, ...data] = rows;
  if (!header) return [];
  // Doppelte Spaltennamen unterscheidbar machen, damit keine Spalte die andere überschreibt
  const seen = new Map<string, number>();
  const keys = header.map((h, i) => {
    const k = h.trim() || `Spalte ${i + 1}`, n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    return n > 1 ? `${k} (${n})` : k;
  });
  return data.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? "").trim()])));
}

const ALIASES: Record<string, string[]> = {
  first_name: ["first_name", "firstname", "first name", "vorname"],
  last_name: ["last_name", "lastname", "last name", "nachname"],
  company: ["company", "firma", "unternehmen", "company name"],
  position: ["position", "title", "job title", "titel"],
  linkedin_url: ["linkedin_url", "linkedin", "linkedin url", "profile url", "profil", "url"],
  email: ["email", "e-mail", "mail", "email address", "e-mail-adresse"],
};

export const IMPORT_FIELDS = Object.keys(ALIASES) as (keyof typeof ALIASES)[];

/**
 * Eigene Spaltenzuordnung (Feld → Spaltenname aus der Datei): baut für jede Zeile einen Datensatz,
 * der nur die gewählten Spalten enthält. Fehlt eine Zuordnung, bleibt das Feld leer (nichts wird erraten).
 */
export function applyMapping(rows: Record<string, string>[], map: Record<string, unknown>): Record<string, string>[] {
  const columns = new Set(Object.keys(rows[0] ?? {}));
  return rows.map((r) => Object.fromEntries(IMPORT_FIELDS.map((f) => {
    const col = map[f];
    return [f, typeof col === "string" && columns.has(col) ? r[col] ?? "" : ""];
  })));
}

const lowerKeys = (rec: Record<string, string>) => Object.fromEntries(Object.entries(rec).map(([k, v]) => [k.toLowerCase(), v]));
const pick = (lower: Record<string, string>, field: string) => (ALIASES[field] ?? []).map((n) => lower[n]).find((v) => v) ?? "";

/** Rohwert eines Feldes, so wie er in der Datei steht (für Hinweise im Fehlerbericht). */
export const rawField = (rec: Record<string, string>, field: string) => pick(lowerKeys(rec), field);

export function mapContact(rec: Record<string, string>) {
  const lower = lowerKeys(rec);
  const out: Record<string, string> = {};
  for (const field of Object.keys(ALIASES)) out[field] = pick(lower, field);
  if (out.linkedin_url) out.linkedin_url = normalizeLinkedInUrl(out.linkedin_url);
  return out as {
    first_name: string; last_name: string; company: string;
    position: string; linkedin_url: string; email: string;
  };
}

/** Gibt eine saubere Profil-URL zurück oder "" wenn es keine LinkedIn-Profil-URL ist. */
export function normalizeLinkedInUrl(url: string): string {
  let u: URL;
  try {
    const raw = url.trim();
    u = new URL(/^(www\.|[a-z]{1,3}\.)?linkedin\.com\//i.test(raw) ? `https://${raw}` : raw);
  } catch {
    return "";
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return "";
  if (!/^([a-z]{1,3}\.|www\.)?linkedin\.com$/i.test(u.hostname)) return "";
  const m = u.pathname.match(/^\/in\/([^/?#]+)/i);
  if (!m) return "";
  let slug = m[1];
  try {
    slug = decodeURIComponent(slug);
  } catch {
    // fehlerhafte %-Kodierung: Slug unverändert übernehmen
  }
  if (!slug || /\s/.test(slug)) return "";
  // LinkedIns interne Kennungen (ACoAA…) unterscheiden Groß- und Kleinschreibung, normale Profilnamen nicht
  return `https://www.linkedin.com/in/${/^AC[ow][A-Za-z0-9_-]{8,}$/.test(slug) ? slug : slug.toLowerCase()}/`;
}
