/**
 * Webhooks: Ereignisse an Zapier, Make, n8n o. Ä. schicken (JSON per POST)
 * oder Kontakte direkt in HubSpot anlegen/aktualisieren und eine Notiz anhängen.
 * Fehlgeschlagene Zustellungen werden mit wachsender Wartezeit wiederholt.
 */
import { createHmac } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { db } from "../db.ts";
import { collectEvents, EVENT_LABELS } from "./events.ts";
import { isoToSql, type WebhookRow } from "./store.ts";
import type { Contact, IntegrationEvent, IntegrationEventType } from "../types.ts";
import { escapeHtml } from "../util.ts";
import { klartext } from "../texte.ts";

export interface EventPayload {
  source: "outreach-bot";
  event: IntegrationEventType;
  event_label: string;
  occurred_at: string;
  detail: string | null;
  channel: "linkedin" | "email" | null;
  contact: {
    id: number;
    first_name: string;
    last_name: string;
    full_name: string;
    company: string;
    position: string;
    linkedin_url: string | null;
    email: string | null;
  };
  campaign: { id: number; name: string } | null;
}

export function buildPayload(ev: IntegrationEvent): EventPayload | null {
  const c = db.prepare("SELECT * FROM contacts WHERE id = ?").get(ev.contactId) as unknown as Contact | undefined;
  if (!c) return null;
  const k = ev.campaignId == null
    ? undefined
    : (db.prepare("SELECT id, name FROM campaigns WHERE id = ?").get(ev.campaignId) as
        { id: number; name: string } | undefined);
  return {
    source: "outreach-bot",
    event: ev.type,
    event_label: EVENT_LABELS[ev.type],
    occurred_at: ev.occurredAt,
    detail: ev.detail,
    channel: ev.channel ?? null,
    contact: {
      id: c.id,
      first_name: c.first_name,
      last_name: c.last_name,
      full_name: `${c.first_name} ${c.last_name}`.trim(),
      company: c.company,
      position: c.position,
      linkedin_url: c.linkedin_url,
      email: c.email,
    },
    campaign: k ? { id: k.id, name: k.name } : null,
  };
}

function activeHooks(): WebhookRow[] {
  return db.prepare("SELECT * FROM integration_webhooks WHERE active = 1").all() as unknown as WebhookRow[];
}

/** Legt für jedes Ereignis und jeden passenden Webhook eine Zustellung an. */
export function enqueue(events: IntegrationEvent[]): number {
  if (!events.length) return 0;
  const hooks = activeHooks().map((h) => ({ ...h, events: new Set(JSON.parse(h.events_json) as string[]) }));
  const ins = db.prepare("INSERT INTO integration_deliveries (webhook_id, event, payload_json) VALUES (?, ?, ?)");
  let n = 0;
  for (const ev of events) {
    const targets = hooks.filter((h) => h.events.has(ev.type));
    if (!targets.length) continue;
    const payload = buildPayload(ev);
    if (!payload) continue;
    for (const h of targets) {
      ins.run(h.id, ev.type, JSON.stringify(payload));
      n++;
    }
  }
  return n;
}

/** Wartezeiten bis zum nächsten Versuch (Minuten). Nach dem letzten gilt die Zustellung als gescheitert. */
const BACKOFF_MIN = [1, 5, 30, 120, 720];

export interface SendResult { ok: boolean; code?: number; error?: string }

/**
 * Ein Webhook darf nie den Bot selbst oder Rechner-Dienste wie die Cloud-Metadaten ansprechen:
 * sonst könnte ein Verwalter über die Webhook-Adresse Funktionen aufrufen, die nur der Inhaber hat.
 * Andere lokale Dienste (z. B. ein eigenes n8n auf dem PC) bleiben erlaubt.
 */
/** IPv4-mapped IPv6 (::ffff:7f00:1 oder ::ffff:127.0.0.1) auf die IPv4-Schreibweise zurückführen. */
function normalizeIp(ip: string): string {
  const v = ip.toLowerCase().replace(/^\[|\]$/g, "");
  const m = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(v);
  if (m) { const a = parseInt(m[1], 16), b = parseInt(m[2], 16); return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`; }
  return v.replace(/^::ffff:/, "");
}
function isLoopbackOrAny(ip: string): boolean {
  const v = normalizeIp(ip);
  return v === "::1" || v === "::" || v.startsWith("127.") || v === "0.0.0.0";
}
function isLinkLocal(ip: string): boolean {
  const v = normalizeIp(ip);
  return v.startsWith("169.254.") || v.startsWith("fe80:") || v.startsWith("fd00:ec2");
}
export async function webhookUrlProblem(raw: string, resolve: (h: string) => Promise<string[]> = defaultResolve): Promise<string | null> {
  let u: URL;
  try { u = new URL(raw); } catch { return "Webhook-URL ist ungültig"; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return "Nur http(s)-URLs erlaubt";
  if (u.username || u.password) return "Zugangsdaten gehören nicht in die Webhook-URL";
  const host = u.hostname.replace(/^\[|\]$/g, "");
  let ips: string[];
  try { ips = isIP(host) ? [host] : host.toLowerCase() === "localhost" || host.toLowerCase().endsWith(".localhost") ? ["127.0.0.1"] : await resolve(host); } catch { return null; } // nicht auflösbar: der Versand scheitert ohnehin
  const port = Number(u.port || (u.protocol === "https:" ? 443 : 80));
  const own = [Number(process.env.PORT ?? 3000), Number(process.env.REMOTE_PORT || 3001)];
  for (const ip of ips) {
    if (isLinkLocal(ip)) return "Diese Adresse ist für Webhooks nicht erlaubt";
    if (isLoopbackOrAny(ip) && own.includes(port)) return "Ein Webhook darf nicht auf den Bot selbst zeigen";
  }
  return null;
}
async function defaultResolve(h: string): Promise<string[]> {
  return (await lookup(h, { all: true })).map((a) => a.address);
}

async function postJson(url: string, body: string, headers: Record<string, string>): Promise<SendResult> {
  try {
    const problem = await webhookUrlProblem(url);
    if (problem) return { ok: false, error: problem };
    const res = await fetch(url, {
      redirect: "error", // eine Weiterleitung könnte die Prüfung umgehen
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "outreach-bot", ...headers },
      body,
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) return { ok: true, code: res.status };
    return { ok: false, code: res.status, error: gegenstelleFehler(res.status) };
  } catch (e) {
    return { ok: false, error: klartext(e) };
  }
}

/** Antwort der Gegenstelle abgelehnt: sagt, was zu prüfen ist (nicht „Zugänge“, die Adresse steht in der Verbindung). */
function gegenstelleFehler(status: number): string {
  if (status === 429) return klartext({ status });
  if (status >= 500) return klartext({ status });
  return `Das andere Programm hat die Daten nicht angenommen (Status ${status}). Bitte prüfe die Internetadresse und den Zugangsschlüssel in dieser Verbindung.`;
}

export function sign(secret: string, body: string): string {
  return "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
}

async function sendWebhook(h: WebhookRow, payload: EventPayload): Promise<SendResult> {
  if (!h.url) return { ok: false, error: "Es fehlt die Internetadresse. Bitte trage sie ein." };
  const body = JSON.stringify(payload);
  const headers: Record<string, string> = { "X-Outreach-Event": payload.event };
  if (h.secret) headers["X-Outreach-Signature"] = sign(h.secret, body);
  return postJson(h.url, body, headers);
}

// ---- HubSpot ----

const HUBSPOT = "https://api.hubapi.com";

async function hubspot(token: string, path: string, body: unknown): Promise<{ ok: boolean; code: number; json: any; text: string }> {
  const res = await fetch(HUBSPOT + path, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* keine JSON-Antwort */ }
  return { ok: res.ok, code: res.status, json, text: text.slice(0, 300) };
}

/**
 * Legt den Kontakt in HubSpot an oder aktualisiert ihn (Schlüssel: E-Mail-Adresse)
 * und hängt eine Notiz mit dem Ereignis an. Kontakte ohne E-Mail werden übersprungen.
 */
async function sendHubspot(h: WebhookRow, p: EventPayload): Promise<SendResult> {
  if (!h.secret) return { ok: false, error: "Es fehlt der Zugangsschlüssel für HubSpot. Bitte trage ihn ein." };
  const email = p.contact.email?.trim().toLowerCase();
  if (!email) return { ok: true, error: "Übersprungen: Der Kontakt hat keine E-Mail-Adresse." };
  try {
    const props: Record<string, string> = { email };
    if (p.contact.first_name) props.firstname = p.contact.first_name;
    if (p.contact.last_name) props.lastname = p.contact.last_name;
    if (p.contact.company) props.company = p.contact.company;
    if (p.contact.position) props.jobtitle = p.contact.position;
    const up = await hubspot(h.secret, "/crm/v3/objects/contacts/batch/upsert", {
      inputs: [{ idProperty: "email", id: email, properties: props }],
    });
    if (!up.ok) return { ok: false, code: up.code, error: `HubSpot hat den Kontakt nicht angenommen. ${gegenstelleFehler(up.code)}` };
    const contactId = up.json?.results?.[0]?.id;
    if (!contactId) return { ok: false, code: up.code, error: "HubSpot hat den Kontakt nicht angelegt. Bitte versuche es später noch einmal." };

    const lines = [
      `<b>${p.event_label}</b>`,
      p.campaign ? `Kampagne: ${escapeHtml(p.campaign.name)}` : "",
      p.detail ? escapeHtml(p.detail) : "",
      p.contact.linkedin_url ? `LinkedIn: ${escapeHtml(p.contact.linkedin_url)}` : "",
      "(Outreach-Bot)",
    ].filter(Boolean);
    const note = await hubspot(h.secret, "/crm/v3/objects/notes", {
      properties: { hs_timestamp: p.occurred_at, hs_note_body: lines.join("<br>") },
      // 202 = Notiz → Kontakt
      associations: [{ to: { id: contactId }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: 202 }] }],
    });
    if (!note.ok) return { ok: false, code: note.code, error: `HubSpot hat die Notiz nicht angenommen. ${gegenstelleFehler(note.code)}` };
    return { ok: true, code: note.code };
  } catch (e) {
    return { ok: false, error: klartext(e) };
  }
}

/** Prüft ein HubSpot-Token, ohne etwas anzulegen. */
export async function testHubspotToken(token: string): Promise<SendResult> {
  try {
    const res = await fetch(HUBSPOT + "/crm/v3/objects/contacts?limit=1", {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) return { ok: true, code: res.status };
    return { ok: false, code: res.status, error: gegenstelleFehler(res.status) };
  } catch (e) {
    return { ok: false, error: klartext(e) };
  }
}

export function send(h: WebhookRow, payload: EventPayload): Promise<SendResult> {
  return h.kind === "hubspot" ? sendHubspot(h, payload) : sendWebhook(h, payload);
}

/** Verschickt fällige Zustellungen (höchstens `max` pro Aufruf). */
export async function deliverDue(max = 25): Promise<number> {
  const rows = db
    .prepare(
      `SELECT w.*, d.id AS delivery_id, d.attempts, d.payload_json FROM integration_deliveries d
       JOIN integration_webhooks w ON w.id = d.webhook_id
       WHERE d.status = 'pending' AND d.next_attempt_at <= datetime('now') AND w.active = 1
       ORDER BY d.id LIMIT ?`,
    )
    .all(max) as unknown as (WebhookRow & { delivery_id: number; attempts: number; payload_json: string })[];
  for (const r of rows) {
    const result = await send(r, JSON.parse(r.payload_json));
    const attempts = r.attempts + 1;
    if (result.ok) {
      db.prepare(
        "UPDATE integration_deliveries SET status='sent', attempts=?, sent_at=datetime('now'), response_code=?, last_error=? WHERE id=?",
      ).run(attempts, result.code ?? null, result.error ?? null, r.delivery_id);
    } else if (attempts > BACKOFF_MIN.length) {
      db.prepare("UPDATE integration_deliveries SET status='failed', attempts=?, response_code=?, last_error=? WHERE id=?")
        .run(attempts, result.code ?? null, result.error ?? null, r.delivery_id);
    } else {
      const next = new Date(Date.now() + BACKOFF_MIN[attempts - 1] * 60_000);
      db.prepare("UPDATE integration_deliveries SET attempts=?, next_attempt_at=?, response_code=?, last_error=? WHERE id=?")
        .run(attempts, isoToSql(next), result.code ?? null, result.error ?? null, r.delivery_id);
    }
  }
  return rows.length;
}

async function runOnceUnlocked(): Promise<{ events: number; queued: number; delivered: number }> {
  // Cursor und Zustellungen gemeinsam speichern, damit bei einem Fehler kein Ereignis verloren geht
  let events: IntegrationEvent[] = [];
  let queued = 0;
  db.exec("BEGIN IMMEDIATE");
  try {
    events = collectEvents();
    queued = enqueue(events);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  const delivered = await deliverDue();
  return { events: events.length, queued, delivered };
}

let running: Promise<{ events: number; queued: number; delivered: number }> | null = null;

/**
 * Ein Durchlauf: neue Ereignisse einsammeln, einreihen, zustellen.
 * Läuft schon einer (Takt oder Knopf "Jetzt prüfen"), wird auf ihn gewartet statt doppelt zu senden.
 */
export function runOnce(): Promise<{ events: number; queued: number; delivered: number }> {
  if (!running) running = runOnceUnlocked().finally(() => { running = null; });
  return running;
}

let timer: NodeJS.Timeout | null = null;

/** Startet die Hintergrundprüfung (alle 30 Sekunden). Mehrfacher Aufruf ist harmlos. */
export function startDispatcher(intervalMs = 30_000): void {
  if (timer) return;
  const loop = async () => {
    try {
      await runOnce();
    } catch (e) {
      console.error("[Integrationen]", (e as Error).message);
    }
  };
  void loop();
  timer = setInterval(loop, intervalMs);
  timer.unref();
}

export function stopDispatcher(): void {
  if (timer) clearInterval(timer);
  timer = null;
}

/** Beispiel-Ereignis für "Testen"-Knopf in der Oberfläche. */
export function samplePayload(type: IntegrationEventType = "replied"): EventPayload {
  return {
    source: "outreach-bot",
    event: type,
    event_label: EVENT_LABELS[type],
    occurred_at: new Date().toISOString(),
    detail: "Test aus dem Outreach-Bot",
    channel: type === "replied" ? "linkedin" : null,
    contact: {
      id: 0,
      first_name: "Max",
      last_name: "Mustermann",
      full_name: "Max Mustermann",
      company: "Beispiel GmbH",
      position: "Geschäftsführer",
      linkedin_url: "https://www.linkedin.com/in/max-mustermann-beispiel/",
      email: "max.mustermann@example.com",
    },
    campaign: { id: 0, name: "Testkampagne" },
  };
}
