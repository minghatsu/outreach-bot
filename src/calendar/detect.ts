/**
 * Erkennt in neuen Nachrichten (LinkedIn, E-Mail, Formular-Mails der Homepage) Terminzusagen und -anfragen
 * und trägt sie automatisch in den Kalender ein. Vorher filtert eine billige Textprüfung, damit das kleine
 * Modell nur bei Nachrichten gefragt wird, in denen es um einen Termin gehen kann.
 */
import { db, getAccountSetting } from "../db.ts";
import { withAccount } from "../scope.ts";
import { onNewInbound, type NewInbound } from "../events.ts";
import * as inbox from "../inbox/store.ts";
import { askJson, isConfigured } from "../ai/claude.ts";
import * as cal from "./store.ts";

export const TZ = "Europe/Berlin";

/** Wandelt eine Berliner Ortszeit ("2026-12-01T14:30") in UTC "YYYY-MM-DD HH:MM:SS" um (Sommerzeit inklusive). */
export function localToUtc(local: string, tz = TZ): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(local);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const offsetAt = (t: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" })
      .formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - t;
  };
  let t = guess - offsetAt(guess);
  t = guess - offsetAt(t);
  return new Date(t).toISOString().slice(0, 19).replace("T", " ");
}

export const sqlToLocalText = (utc: string, tz = TZ) =>
  new Date(utc.replace(" ", "T") + "Z").toLocaleString("de-DE", { timeZone: tz, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

const HINT = /\b(termin|gespräch|gespraech|call|telefonat|telko|zoom|teams|meet|treffen|kennenlern|beratung|demo|uhr|morgen|übermorgen|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|nächste woche|diese woche|passt|zusage|zusagen|einverstanden|gerne|buchen|rückruf|anfrage)\b|\b\d{1,2}[:.]\d{2}\b|\b\d{1,2}\.\d{1,2}\./i;
export const looksLikeScheduling = (text: string) => HINT.test(text);

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "start", "durationMin", "title", "place"],
  properties: {
    kind: { type: "string", enum: ["agreed", "request", "none"] },
    start: { type: "string", description: "Lokale Zeit YYYY-MM-DDTHH:MM oder leer" },
    durationMin: { type: "integer" },
    title: { type: "string" },
    place: { type: "string" },
  },
};

interface Found { kind: "agreed" | "request" | "none"; start: string; durationMin: number; title: string; place: string }

export async function detect(turns: { who: "me" | "them"; text: string }[], name: string, now = new Date()): Promise<Found | null> {
  const today = now.toLocaleString("de-DE", { timeZone: TZ, weekday: "long", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const system = [
    "Du erkennst Termine in Geschäfts-Nachrichten. Antworte nur nach Schema.",
    `Jetzt ist ${today} (Zeitzone Berlin). Rechne relative Angaben wie „morgen“ oder „Donnerstag“ in ein Datum um (immer in der Zukunft).`,
    'kind="agreed": Es ist ein konkretes Gespräch mit Datum UND Uhrzeit fest vereinbart oder vom Gegenüber klar zugesagt (auch „passt, gerne“ auf einen vorgeschlagenen Termin).',
    'kind="request": Das Gegenüber wünscht ein Gespräch/Rückruf, aber ohne feste Zeit, oder nennt nur einen Wunsch, der noch bestätigt werden muss.',
    'kind="none": Sonst. Bei "request" und "none" start leer lassen. title kurz (z. B. „Gespräch mit Anna Muster“), place z. B. „Telefon“, „Zoom“ oder leer.',
  ].join("\n");
  const text = turns.slice(-6).map((t) => `${t.who === "me" ? "Ich" : name || "Gegenüber"}: ${t.text.replace(/\s+/g, " ").trim().slice(0, 700)}`).join("\n");
  const r = (await askJson(system, text, SCHEMA)) as Found;
  return r && typeof r.kind === "string" ? r : null;
}

/** Eine neue eingehende Nachricht prüfen und gegebenenfalls einen Termin anlegen. Gibt den Termin zurück. */
export async function handleInbound(e: NewInbound): Promise<cal.Appointment | null> {
  // Das Ereignis kommt ohne Konto-Zusammenhang: der Termin gehört zu dem Konto, in dem die Unterhaltung liegt.
  const conv = inbox.getConversation(e.conversationId);
  if (!conv) return null;
  return withAccount(conv.account_id, () => handleInboundIn(e, conv));
}

async function handleInboundIn(e: NewInbound, conv: inbox.Conversation): Promise<cal.Appointment | null> {
  if (!getAccountSetting("calendarAuto", true) || !isConfigured()) return null;
  const msgs = inbox.messagesOf(conv.id);
  const last = msgs[msgs.length - 1];
  if (!last || last.direction !== "in" || !looksLikeScheduling(`${last.subject} ${last.body}`)) return null;
  const name = conv.counterpart_name || e.name;
  const found = await detect(msgs.map((m) => ({ who: m.direction === "out" ? "me" : "them", text: `${m.subject ? m.subject + ". " : ""}${m.body}` })), name);
  if (!found || found.kind === "none") return null;

  const source: cal.Source = conv.channel === "linkedin" ? "linkedin" : /anfrage|kontaktformular|formular|website|homepage/i.test(`${last.subject} ${last.body.slice(0, 200)}`) ? "website" : "email";
  const base = {
    title: (found.title || `Gespräch mit ${name}`).slice(0, 120), duration_min: found.durationMin || 30,
    contact_id: conv.contact_id ?? null, contact_name: name, contact_email: conv.channel === "email" ? (conv.counterpart_address ?? "") : "",
    place: found.place || "", note: `Automatisch erkannt aus: „${last.body.replace(/\s+/g, " ").trim().slice(0, 300)}“`,
    source, conversation_id: conv.id,
  };
  if (found.kind === "agreed") {
    const utc = localToUtc(found.start);
    if (utc && utc > new Date().toISOString().slice(0, 19).replace("T", " ")) {
      const dup = db.prepare("SELECT id FROM appointments WHERE conversation_id = ? AND starts_at = ?").get(conv.id, utc);
      if (dup) return null;
      // eine offene Anfrage derselben Unterhaltung wird zum festen Termin
      const open = db.prepare("SELECT id FROM appointments WHERE conversation_id = ? AND status = 'request' LIMIT 1").get(conv.id) as { id: number } | undefined;
      return open ? cal.update(open.id, { ...base, starts_at: utc, status: "confirmed" }) : cal.create({ ...base, starts_at: utc, status: "confirmed" });
    }
  }
  const open = db.prepare("SELECT id FROM appointments WHERE conversation_id = ? AND status = 'request'").get(conv.id);
  if (open) return null;
  return cal.create({ ...base, starts_at: null, status: "request" });
}

let started = false;
export function startDetection(after?: (a: cal.Appointment) => void): void {
  if (started) return;
  started = true;
  onNewInbound((e) => {
    handleInbound(e).then((a) => a && after?.(a)).catch((err) => console.error("Termin-Erkennung:", (err as Error).message));
  });
}
