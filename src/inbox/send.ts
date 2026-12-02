import { logAction } from "../db.ts";
import { recordActionFailure } from "../problems.ts";
import { canDo } from "../limits.ts";
import { isPaused, pause } from "../engine.ts";
import * as li from "../linkedin.ts";
import { blockReason } from "../watchdog.ts";
import * as store from "./store.ts";
import { replyByEmail } from "./email-sync.ts";
import { MANUAL_PAUSE } from "./sync.ts";

// Austauschbar, damit Tests nichts wirklich an LinkedIn schicken
let liReply: typeof li.replyInThread = li.replyInThread;
export function __setLinkedInReply(f: typeof li.replyInThread | null): void { liReply = f ?? li.replyInThread; }

/** Sicher nichts gesendet (gesperrt, nicht möglich oder von LinkedIn abgelehnt): ein neuer Versuch kann nicht doppelt senden. */
export class NotSentError extends Error {}

/** Warum eine LinkedIn-Antwort gerade nicht rausgehen darf (oder null). Gilt für Direktsenden und Geplantes. */
export function linkedInReplyBlocker(conv: store.Conversation): string | null {
  if (!conv.thread_url) return "Diese Unterhaltung wurde noch nicht von LinkedIn abgerufen";
  const p = isPaused();
  if (p.paused && p.reason !== MANUAL_PAUSE) return `Der Planer wurde angehalten: ${p.reason ?? "unbekannter Grund"}. Zum Schutz deines Kontos bitte direkt in LinkedIn antworten.`;
  const wd = blockReason("message");
  if (wd) return wd;
  if (!canDo("message")) return "Tageslimit für LinkedIn-Nachrichten erreicht. Bitte direkt in LinkedIn antworten.";
  return null;
}

/** Antwort in einer Unterhaltung wirklich senden (E-Mail oder LinkedIn) und im Verlauf eintragen. */
export async function sendReply(conv: store.Conversation, text: string, note = "Antwort aus der Inbox"): Promise<void> {
  if (conv.channel === "email") return replyByEmail(conv, text);
  const block = linkedInReplyBlocker(conv);
  if (block) throw new NotSentError(block);
  const r = await liReply(conv.thread_url!, text);
  logAction("message", r.kind === "done", r.kind === "done" ? note : (r as { detail?: string }).detail ?? null, conv.contact_id ?? undefined);
  if (r.kind === "fail") recordActionFailure("message", r.detail);
  if (r.kind === "pause") pause(r.detail);
  if (r.kind !== "done") throw new NotSentError((r as { detail?: string }).detail ?? "Senden fehlgeschlagen");
  store.addMessage(conv.id, {
    externalId: `li:reply:${conv.id}:${store.sha(text)}:${Date.now()}`,
    direction: "out",
    senderName: "",
    body: text,
    at: new Date(),
  });
}
