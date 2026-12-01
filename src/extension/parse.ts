import type { ParsedProfile } from "../inbox/profile.ts";

const DEGREE = /^([·•]\s*.*|\(?[123]\.?\)?|[123]\.\s?Grad|(1st|2nd|3rd)|·?\s?(1st|2nd|3rd)\b.*|\d\.\s?Grad.*)$/i;
const NOISE = /^(vernetzen|connect|folgen|follow|nachricht|message|ausstehend|pending|mehr|more|premium|status.*|ist online|gemeinsame kontakte.*|.*gemeinsame(r|n)? kontakt.*|.*mutual connection.*|\d+ (gemeinsame|mutual).*|aktuell:.*|current:.*|ansehen|view|.*folgt.*|.*follows.*)$/i;

/** Titel und Zusätze hinter dem Namen entfernen und in Vor- und Nachname teilen. */
export function splitName(full: string): { first: string; last: string } {
  const n = full.replace(/\s*[•·].*$/, "").replace(/\s*[,(].*$/, "").replace(/\b(dr|prof|dipl|ing|mag|mba|msc|bsc)\b\.?/gi, " ").replace(/\s+/g, " ").trim();
  const parts = n.split(" ").filter(Boolean);
  if (parts.length <= 1) return { first: parts[0] ?? "", last: "" };
  return { first: parts.slice(0, -1).join(" "), last: parts[parts.length - 1] };
}

/** Eintrag aus einer Suchergebnis- oder Kontaktliste: Name, Grad, Headline, Ort. Bewusst tolerant. */
export function parseCardText(text: string, name = ""): ParsedProfile {
  const lines = text.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean)
    .filter((l, i, a) => l !== a[i - 1]);
  const out: ParsedProfile = { headline: "", region: "", company: "", position: "" };
  const start = name ? lines.findIndex((l) => l === name || l.startsWith(`${name} `)) : -1;
  const rest = lines.slice(start + 1).filter((l) => !DEGREE.test(l) && !NOISE.test(l) && l !== name && l.length > 2);
  if (rest[0]) out.headline = rest[0].slice(0, 300);
  if (rest[1] && !/^(aktuell|current)/i.test(rest[1])) out.region = rest[1].slice(0, 200);
  if (out.headline) {
    const m = out.headline.match(/(?:\s(?:bei|at)\s|\s@\s?)([^|•·,]{2,80})/i);
    if (m) out.company = m[1].trim();
    out.position = out.headline.split(/\s*[|•·]\s*/)[0].replace(/\s(?:bei|at)\s.*$/i, "").slice(0, 120);
  }
  return out;
}
