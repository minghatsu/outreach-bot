import type { Contact, FinderResult } from "../types.ts";

/** Ein Anbieter, der zu Name + Firma (oder LinkedIn-Profil) eine geschäftliche E-Mail-Adresse sucht. */
export interface FinderProvider {
  name: string;
  /** signal bricht laufende Abfragen ab (z. B. beim Abbrechen der Massen-Suche). */
  find(contact: Contact, signal?: AbortSignal): Promise<FinderResult>;
}

type Fetch = typeof fetch;

/** Fehler, bei dem die Massen-Suche anhalten soll (Key falsch, Guthaben leer, Rate-Limit). */
export class ProviderStopError extends Error {}

const COMMON_TLDS = new Set(["de", "com", "net", "org", "io", "eu", "at", "ch", "co", "ai", "app", "dev", "info",
  "biz", "fr", "nl", "be", "uk", "it", "es", "pl", "dk", "se", "no", "fi", "lu", "li", "us", "digital", "tech", "gmbh"]);

/**
 * Grobe Domain-Erkennung, falls im Firmenfeld schon eine Website steht (z. B. "acme.de").
 * Ohne "http(s)://" oder "www." nur bei bekannter Endung, damit "s.Oliver" als Firmenname gilt.
 */
export function domainFromCompany(company: string): string | null {
  const m = company.trim().toLowerCase().match(/^(https?:\/\/)?(www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)\/?$/);
  if (!m) return null;
  const tld = m[3].split(".").pop()!;
  return m[1] || m[2] || COMMON_TLDS.has(tld) ? m[3] : null;
}

/** Wartet ms Millisekunden; bricht bei signal sofort ab. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new ProviderStopError("Abgebrochen"));
    const t = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); reject(new ProviderStopError("Abgebrochen")); };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function stopOnHttp(provider: string, status: number, body: string): never {
  if (status === 401 || status === 403) throw new ProviderStopError(`${provider} nimmt den Schlüssel nicht an. Bitte prüfe ihn unter Einstellungen → Zugänge.`);
  if (status === 402) throw new ProviderStopError(`Das Guthaben bei ${provider} ist aufgebraucht. Bitte lade es dort wieder auf.`);
  if (status === 429) throw new ProviderStopError(`${provider} hat gerade zu viele Anfragen. Bitte versuche es in ein paar Minuten noch einmal.`);
  throw new Error(`${provider} hat gerade ein Problem. Bitte versuche es später noch einmal.`);
}

/** Hunter.io Email Finder: https://hunter.io/api-documentation/v2#email-finder (1 Credit pro Treffer). */
export function hunter(apiKey: string, fetchFn: Fetch = fetch): FinderProvider {
  return {
    name: "hunter",
    async find(c, signal) {
      if (!c.first_name || !c.last_name || !c.company) {
        return { email: null, score: null, status: "missing_data", provider: "hunter" };
      }
      const q = new URLSearchParams({ first_name: c.first_name, last_name: c.last_name, api_key: apiKey });
      const domain = domainFromCompany(c.company);
      if (domain) q.set("domain", domain); else q.set("company", c.company);
      const res = await fetchFn(`https://api.hunter.io/v2/email-finder?${q}`, { signal });
      const text = await res.text();
      if (res.status === 404) return { email: null, score: null, status: "not_found", provider: "hunter" };
      if (!res.ok) stopOnHttp("Hunter", res.status, text);
      const data = (JSON.parse(text) as {
        data?: { email?: string | null; score?: number | null; verification?: { status?: string | null } };
      }).data;
      return {
        email: data?.email ?? null,
        score: data?.score ?? null,
        status: data?.email ? data.verification?.status ?? "unknown" : "not_found",
        provider: "hunter",
      };
    },
  };
}

/**
 * Dropcontact (DSGVO-konform, Frankreich): https://developer.dropcontact.com
 * Arbeitet asynchron: Anfrage abschicken, dann Ergebnis abholen. Nutzt auch das LinkedIn-Profil.
 */
export function dropcontact(
  apiKey: string,
  fetchFn: Fetch = fetch,
  opts: { pollMs?: number; maxPolls?: number } = {},
): FinderProvider {
  const pollMs = opts.pollMs ?? 5000;
  const maxPolls = opts.maxPolls ?? 36; // ca. 3 Minuten
  const headers = { "Content-Type": "application/json", "X-Access-Token": apiKey };
  return {
    name: "dropcontact",
    async find(c, signal) {
      if (!(c.first_name && c.last_name && c.company) && !c.linkedin_url) {
        return { email: null, score: null, status: "missing_data", provider: "dropcontact" };
      }
      const rec: Record<string, string> = {};
      if (c.first_name) rec.first_name = c.first_name;
      if (c.last_name) rec.last_name = c.last_name;
      if (c.company) {
        const domain = domainFromCompany(c.company);
        if (domain) rec.website = domain; else rec.company = c.company;
      }
      if (c.linkedin_url) rec.linkedin = c.linkedin_url;

      const start = await fetchFn("https://api.dropcontact.com/v1/enrich/all", {
        method: "POST", headers, signal, body: JSON.stringify({ data: [rec], siren: false, language: "de" }),
      });
      const startText = await start.text();
      if (!start.ok) stopOnHttp("Dropcontact", start.status, startText);
      const started = JSON.parse(startText) as { request_id?: string; error?: boolean; reason?: string };
      if (started.error || !started.request_id) {
        throw new ProviderStopError(`Dropcontact: ${started.reason ?? "Anfrage abgelehnt"}`);
      }

      for (let i = 0; i < maxPolls; i++) {
        await sleep(pollMs, signal);
        const res = await fetchFn(`https://api.dropcontact.com/v1/enrich/all/${started.request_id}`, { headers, signal });
        const text = await res.text();
        if (!res.ok) stopOnHttp("Dropcontact", res.status, text);
        const out = JSON.parse(text) as {
          success?: boolean; error?: boolean; reason?: string;
          data?: { email?: { email: string; qualification?: string }[] }[];
        };
        if (out.error) throw new Error("Dropcontact konnte die Adresse nicht suchen. Bitte versuche es später noch einmal.");
        if (!out.success) continue; // noch in Arbeit
        const emails = out.data?.[0]?.email ?? [];
        // Nur personenbezogene Geschäftsadressen: keine info@-Sammeladressen, keine privaten Postfächer (@perso).
        const rank = (q = "") => q === "nominative@pro" || q === "nominative@pro_nocatchall" ? 95
          : q.startsWith("nominative@pro") ? 70 : -1;
        const best = emails.map((e) => ({ ...e, score: rank(e.qualification) }))
          .filter((e) => e.score > 0).sort((a, b) => b.score - a.score)[0];
        if (!best) return { email: null, score: null, status: "not_found", provider: "dropcontact" };
        return { email: best.email, score: best.score, status: best.qualification ?? "unknown", provider: "dropcontact" };
      }
      throw new Error("Dropcontact hat zu lange gebraucht. Bitte versuche es später noch einmal.");
    },
  };
}

/** Wählt den Anbieter aus der .env: FINDER_PROVIDER=hunter|dropcontact plus HUNTER_API_KEY / DROPCONTACT_API_KEY. */
export function providerFromEnv(env: NodeJS.ProcessEnv = process.env): FinderProvider | null {
  const wanted = (env.FINDER_PROVIDER ?? "").trim().toLowerCase();
  if (wanted === "hunter" && env.HUNTER_API_KEY) return hunter(env.HUNTER_API_KEY);
  if (wanted === "dropcontact" && env.DROPCONTACT_API_KEY) return dropcontact(env.DROPCONTACT_API_KEY);
  // Sonst (leer, Tippfehler oder Key fehlt): der Anbieter, dessen Key gesetzt ist
  if (env.DROPCONTACT_API_KEY) return dropcontact(env.DROPCONTACT_API_KEY);
  if (env.HUNTER_API_KEY) return hunter(env.HUNTER_API_KEY);
  return null;
}
