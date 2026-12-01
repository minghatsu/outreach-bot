/** Wo auf LinkedIn eine Person gefunden wurde. Jede Quelle bekommt beim Import automatisch ein Etikett (Tag). */
export const SOURCES: Record<string, string> = {
  search: "Suche",
  connections: "Kontakte",
  reactions: "Reaktionen",
  comments: "Kommentare",
  event: "Event",
  group: "Gruppe",
  company: "Firma",
  sales: "Sales Navigator",
  profile: "Profil",
};

export const sourceKey = (v: unknown): string => (typeof v === "string" && Object.hasOwn(SOURCES, v) ? v : "");
export const sourceTag = (key: string): string => `Quelle: ${SOURCES[key]}`;

/** Interne LinkedIn-Kennung (ACoAA…/ACwAA…), wie sie Sales Navigator und die Nachrichten liefern. */
export const isMemberId = (urlOrSlug: string): boolean => /(?:\/in\/|^)AC[ow][A-Za-z0-9_-]{8,}\/?$/i.test(urlOrSlug);

const norm = (s: string) => s.toLowerCase().replace(/\b(gmbh|ug|ag|kg|e\.?k\.?|co|mbh|inc|ltd|studio|studios|agentur)\b/g, "").replace(/[^\p{L}\p{N}]+/gu, "");
/** Firmen passen nur, wenn beide angegeben sind und gleich lauten (fehlt eine, ist es zu unsicher). */
export const sameCompany = (a: string, b: string): boolean => !!a && !!b && norm(a) === norm(b);
