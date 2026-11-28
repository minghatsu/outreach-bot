import Anthropic from "@anthropic-ai/sdk";
import type { AiKind, Contact } from "../types.ts";
import {
  buildSystemPrompt, buildUserPrompt, OUTPUT_SCHEMA, parseVariants,
  type AiProfile, type Variant,
} from "./prompt.ts";

/** Modell aus .env (AI_MODEL), sonst das aktuelle Claude Opus. */
export const AI_MODEL = process.env.AI_MODEL || "claude-opus-5-5";

let client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new AiFatalError("ANTHROPIC_API_KEY fehlt in der Datei .env");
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
const EFFORT: Effort = EFFORTS.includes(process.env.AI_EFFORT as Effort) ? (process.env.AI_EFFORT as Effort) : "medium";

export function isConfigured(): boolean {
  return !!process.env.ANTHROPIC_API_KEY;
}

/** Erzeugt Textvorschläge für einen Kontakt. */
export async function generateVariants(
  kind: AiKind, contact: Contact, context: string, profile: AiProfile, n = profile.variants,
): Promise<Variant[]> {
  const count = Math.min(Math.max(1, Math.round(Number(n) || profile.variants || 3)), 5);
  try {
    const response = await getClient().beta.messages.create({
      model: AI_MODEL,
      max_tokens: 16000,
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
      throw new Error("Antwort der KI war zu lang und wurde abgeschnitten. Bitte erneut versuchen.");
    }
    const text = response.content
      .map((b) => (b.type === "text" ? b.text : ""))
      .join("");
    return parseVariants(text).slice(0, count);
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new AiFatalError("API-Schlüssel ungültig (ANTHROPIC_API_KEY prüfen)");
    if (e instanceof Anthropic.PermissionDeniedError) throw new AiFatalError("Kein Zugriff auf das Modell. AI_MODEL in .env prüfen.");
    if (e instanceof Anthropic.NotFoundError) throw new AiFatalError(`Modell ${AI_MODEL} nicht gefunden. AI_MODEL in .env prüfen.`);
    if (e instanceof Anthropic.RateLimitError) throw new AiRateLimitError("Zu viele Anfragen an die KI. Bitte kurz warten.");
    if (e instanceof Anthropic.APIConnectionError) throw new Error("Keine Verbindung zur Claude-API");
    if (e instanceof Anthropic.APIError) throw new Error(`Claude-API Fehler ${e.status}: ${e.message}`);
    throw e;
  }
}
