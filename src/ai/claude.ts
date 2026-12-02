import Anthropic from "@anthropic-ai/sdk";
import { createHash } from "node:crypto";
import type { AiKind, Contact } from "../types.ts";
import {
  buildReplyPrompt, buildSystemPrompt, buildUserPrompt, OUTPUT_SCHEMA, parseVariants, REPLY_MAX_CHARS,
  type AiProfile, type ReplyTurn, type Variant,
} from "./prompt.ts";

/** Modell aus .env (AI_MODEL). Standard: das kleine, günstige Haiku. Für bessere Texte z. B. claude-sonnet-5-5 eintragen. */
export const AI_MODEL = process.env.AI_MODEL || "claude-haiku-5-5";

let client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new AiFatalError("Für den KI-Assistenten fehlt der Zugang (Einstellungen, Zugänge)");
  }
  client ??= new Anthropic();
  return client;
}

/** Fehler, bei dem weitere Anfragen sinnlos sind (Schlüssel, Modell, Zugriff). */
export class AiFatalError extends Error {}
/** Die API meldet zu viele Anfragen; später erneut versuchen. */
export class AiRateLimitError extends Error {}

const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
type Effort = (typeof EFFORTS)[number];
// Standard "low": kurze Texte brauchen kein langes Nachdenken und das spart Tokens
const EFFORT: Effort = EFFORTS.includes(process.env.AI_EFFORT as Effort) ? (process.env.AI_EFFORT as Effort) : "low";

/** Gleiche Anfrage innerhalb kurzer Zeit (Doppelklick, erneutes Laden) wird nicht noch einmal bezahlt. */
const CACHE_MS = 2 * 60_000;
const cache = new Map<string, { at: number; variants: Variant[] }>();
const keyOf = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");

export function isConfigured(): boolean {
  return !!process.env.ANTHROPIC_API_KEY;
}

/** Erzeugt Textvorschläge für einen Kontakt. */
export async function generateVariants(
  kind: AiKind, contact: Contact, context: string, profile: AiProfile, n = profile.variants,
): Promise<Variant[]> {
  const count = Math.min(Math.max(1, Math.round(Number(n) || profile.variants || 3)), 5);
  const key = keyOf(AI_MODEL, kind, contact.first_name, contact.last_name, contact.position, contact.company, context, profile, count);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.variants.map((v) => ({ ...v }));
  try {
    const response = await getClient().beta.messages.create({
      model: AI_MODEL,
      // Texte sind kurz (höchstens ca. 1500 Zeichen): knapp bemessen statt 16000
      max_tokens: 500 + count * 700,
      // Lehnt das Hauptmodell aus Sicherheitsgründen ab, springt die API auf ein passendes Ersatzmodell.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: {
        effort: EFFORT,
        format: { type: "json_schema", schema: OUTPUT_SCHEMA as unknown as Record<string, unknown> },
      },
      system: buildSystemPrompt(profile),
      messages: [{ role: "user", content: buildUserPrompt(kind, contact, context, profile, count) }],
    });
    if (response.stop_reason === "refusal") {
      throw new Error("Die KI hat diese Anfrage abgelehnt. Bitte Angebot oder Kontaktinfos prüfen.");
    }
    if (response.stop_reason === "max_tokens") {
      throw new Error("Die Antwort der KI war zu lang und wurde abgeschnitten. Bitte versuche es noch einmal.");
    }
    const text = response.content
      .map((b) => (b.type === "text" ? b.text : ""))
      .join("");
    const variants = parseVariants(text).slice(0, count);
    for (const [k, v] of cache) if (Date.now() - v.at > CACHE_MS) cache.delete(k);
    cache.set(key, { at: Date.now(), variants });
    return variants.map((v) => ({ ...v }));
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new AiFatalError("Der KI-Schlüssel wird nicht angenommen. Bitte prüfe ihn unter Einstellungen → Zugänge.");
    if (e instanceof Anthropic.PermissionDeniedError) throw new AiFatalError("Die KI lässt diesen Schlüssel für das gewählte Modell nicht zu. Bitte prüfe den Schlüssel unter Einstellungen → Zugänge.");
    if (e instanceof Anthropic.NotFoundError) throw new AiFatalError("Das gewählte KI-Modell gibt es nicht mehr. Bitte melde dich beim Support, dann tauschen wir es aus.");
    if (e instanceof Anthropic.RateLimitError) throw new AiRateLimitError("Die KI hat gerade zu viele Anfragen. Bitte warte einen Moment und versuche es noch einmal.");
    if (e instanceof Anthropic.APIConnectionError) throw new Error("Die KI ist gerade nicht erreichbar. Bitte prüfe das Internet und versuche es gleich noch einmal.");
    if (e instanceof Anthropic.APIError) throw new Error("Die KI hat gerade ein Problem. Bitte versuche es in ein paar Minuten noch einmal.");
    throw e;
  }
}

/** Entwurf für eine Antwort in einer LinkedIn-Unterhaltung (ein Aufruf, kleines Modell, kurzer Text). */
export async function generateReply(name: string, history: ReplyTurn[], profile: AiProfile): Promise<string> {
  const key = keyOf("reply", AI_MODEL, name, history, profile);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.variants[0].text;
  try {
    const response = await getClient().beta.messages.create({
      model: AI_MODEL,
      max_tokens: 600,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: EFFORT },
      system: buildSystemPrompt(profile),
      messages: [{ role: "user", content: buildReplyPrompt(name, history) }],
    });
    if (response.stop_reason === "refusal") throw new Error("Die KI hat diese Anfrage abgelehnt. Bitte ändere den Text ein wenig und versuche es noch einmal.");
    let text = response.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim().replace(/^["„“]|["“”]$/g, "").trim();
    if (!text) throw new Error("Die KI hat keinen Text geliefert. Bitte erneut versuchen.");
    if (text.length > REPLY_MAX_CHARS + 200) text = text.slice(0, REPLY_MAX_CHARS + 200).replace(/\s+\S*$/, "…");
    cache.set(key, { at: Date.now(), variants: [{ subject: "", text }] });
    return text;
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new AiFatalError("Der KI-Schlüssel wird nicht angenommen. Bitte prüfe ihn unter Einstellungen → Zugänge.");
    if (e instanceof Anthropic.PermissionDeniedError) throw new AiFatalError("Die KI lässt diesen Schlüssel für das gewählte Modell nicht zu. Bitte prüfe den Schlüssel unter Einstellungen → Zugänge.");
    if (e instanceof Anthropic.NotFoundError) throw new AiFatalError("Das gewählte KI-Modell gibt es nicht mehr. Bitte melde dich beim Support, dann tauschen wir es aus.");
    if (e instanceof Anthropic.RateLimitError) throw new AiRateLimitError("Die KI hat gerade zu viele Anfragen. Bitte warte einen Moment und versuche es noch einmal.");
    if (e instanceof Anthropic.APIConnectionError) throw new Error("Die KI ist gerade nicht erreichbar. Bitte prüfe das Internet und versuche es gleich noch einmal.");
    if (e instanceof Anthropic.APIError) throw new Error("Die KI hat gerade ein Problem. Bitte versuche es in ein paar Minuten noch einmal.");
    throw e;
  }
}

/** Kurze strukturierte Anfrage (z. B. Termin erkennen): kleines Modell, wenig Text, JSON nach Schema. */
export async function askJson(system: string, user: string, schema: Record<string, unknown>, maxTokens = 400): Promise<unknown> {
  try {
    const response = await getClient().beta.messages.create({
      model: AI_MODEL,
      max_tokens: maxTokens,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: EFFORT, format: { type: "json_schema", schema } },
      system,
      messages: [{ role: "user", content: user }],
    });
    if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") throw new Error("Die KI hat keine brauchbare Antwort geschrieben. Bitte versuche es noch einmal.");
    return JSON.parse(response.content.map((b) => (b.type === "text" ? b.text : "")).join(""));
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new AiFatalError("Der KI-Schlüssel wird nicht angenommen. Bitte prüfe ihn unter Einstellungen → Zugänge.");
    if (e instanceof Anthropic.RateLimitError) throw new AiRateLimitError("Die KI hat gerade zu viele Anfragen. Bitte warte einen Moment und versuche es noch einmal.");
    throw e;
  }
}
