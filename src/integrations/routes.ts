/**
 * API des Integrationsmoduls, eingehängt unter /api/integrations.
 * Oberfläche: public/integrations.html
 */
import express from "express";
import { db } from "../db.ts";
import "./store.ts";
import { EVENT_LABELS, EVENT_TYPES } from "./events.ts";
import { actionsCsv, contactsCsv, type ExportOptions } from "./export.ts";
import { runOnce, samplePayload, send, startDispatcher, testHubspotToken, webhookUrlProblem } from "./webhooks.ts";
import type { WebhookRow } from "./store.ts";
import type { IntegrationEventType } from "../types.ts";
import { klartext } from "../texte.ts";

const wrap =
  (fn: (req: express.Request, res: express.Response) => unknown) =>
  async (req: express.Request, res: express.Response) => {
    try {
      const out = await fn(req, res);
      if (!res.headersSent) res.json(out ?? { ok: true });
    } catch (e) {
      res.status(400).json({ error: klartext(e) });
    }
  };

function sendCsv(res: express.Response, name: string, csv: string) {
  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${name}-${stamp}.csv"`);
  res.send(csv);
}

const str = (v: unknown) => (typeof v === "string" && v !== "" ? v : undefined);
const num = (v: unknown) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : undefined);
const delim = (v: unknown) => (v === "comma" || v === "," ? "," : ";") as ";" | ",";

/** Passwörter/Tokens nie vollständig an die Oberfläche zurückgeben. */
function publicHook(h: WebhookRow) {
  return {
    id: h.id,
    name: h.name,
    kind: h.kind,
    url: h.url,
    hasSecret: !!h.secret,
    secretHint: h.secret ? "…" + h.secret.slice(-4) : null,
    events: JSON.parse(h.events_json) as string[],
    active: !!h.active,
    created_at: h.created_at,
  };
}

function validate(body: any, existing?: WebhookRow) {
  const kind = (body.kind ?? existing?.kind ?? "webhook") as string;
  if (kind !== "webhook" && kind !== "hubspot") throw new Error("Diese Art von Verbindung gibt es nicht. Bitte wähle eine aus der Liste.");
  const name = String(body.name ?? existing?.name ?? "").trim();
  if (!name) throw new Error("Bitte gib der Verbindung einen Namen.");
  let url: string | null = body.url !== undefined ? String(body.url).trim() || null : existing?.url ?? null;
  if (kind === "webhook") {
    if (!url) throw new Error("Es fehlt die Internetadresse, an die die Daten gehen sollen. Bitte trage sie ein.");
    let u: URL;
    try { u = new URL(url); } catch { throw new Error("Die Internetadresse sieht nicht richtig aus. Bitte kopiere sie noch einmal aus dem anderen Programm."); }
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Die Internetadresse muss mit https:// beginnen. Bitte prüfe sie.");
  } else url = null;
  // Leeres Feld beim Bearbeiten = bisherigen Schlüssel behalten, aber nie über einen Artwechsel hinweg
  // (sonst würde z. B. das HubSpot-Token als Signaturschlüssel an Dritte gehen)
  const keepOld = existing && existing.kind === kind;
  const secret = body.secret !== undefined && String(body.secret).trim() !== ""
    ? String(body.secret).trim()
    : keepOld ? existing.secret : null;
  if (kind === "hubspot" && !secret) throw new Error("Es fehlt der Zugangsschlüssel für HubSpot. Bitte trage ihn ein.");
  const events = (body.events ?? (existing ? JSON.parse(existing.events_json) : [])) as string[];
  if (!Array.isArray(events) || !events.length) throw new Error("Bitte wähle mindestens eine Sache aus, bei der Daten gesendet werden sollen.");
  for (const e of events) if (!EVENT_TYPES.includes(e as IntegrationEventType)) throw new Error("Dieses Ereignis gibt es nicht. Bitte wähle eines aus der Liste.");
  const active = body.active !== undefined ? (body.active ? 1 : 0) : existing?.active ?? 1;
  return { kind, name, url, secret, events_json: JSON.stringify(events), active };
}

function getHook(id: number): WebhookRow {
  const h = db.prepare("SELECT * FROM integration_webhooks WHERE id = ?").get(id) as unknown as WebhookRow | undefined;
  if (!h) throw new Error("Diese Verbindung gibt es nicht mehr. Bitte lade die Seite neu.");
  return h;
}

export function integrationsRouter(opts: { dispatcher?: boolean } = {}): express.Router {
  if (opts.dispatcher !== false) startDispatcher();
  const r = express.Router();

  r.get("/meta", wrap(() => ({
    events: EVENT_TYPES.map((t) => ({ type: t, label: EVENT_LABELS[t] })),
    campaigns: db.prepare("SELECT id, name FROM campaigns ORDER BY id DESC").all(),
  })));

  // ---- CSV-Export ----
  r.get("/export/contacts.csv", wrap((req, res) => {
    const q = req.query;
    const o: ExportOptions = {
      campaignId: num(q.campaign),
      state: str(q.state),
      milestone: ["invited", "accepted", "replied"].includes(String(q.milestone)) ? (q.milestone as ExportOptions["milestone"]) : undefined,
      delimiter: delim(q.sep),
    };
    sendCsv(res, "kontakte", contactsCsv(o).csv);
  }));
  r.get("/export/count", wrap((req) => {
    const q = req.query;
    return {
      count: contactsCsv({
        campaignId: num(q.campaign), state: str(q.state),
        milestone: ["invited", "accepted", "replied"].includes(String(q.milestone)) ? (q.milestone as ExportOptions["milestone"]) : undefined,
      }).count,
    };
  }));
  r.get("/export/actions.csv", wrap((req, res) => {
    sendCsv(res, "aktionen", actionsCsv({ campaignId: num(req.query.campaign), days: num(req.query.days), delimiter: delim(req.query.sep) }).csv);
  }));

  // ---- Webhooks ----
  r.get("/webhooks", wrap(() =>
    (db.prepare("SELECT * FROM integration_webhooks ORDER BY id").all() as unknown as WebhookRow[]).map(publicHook)));

  r.post("/webhooks", wrap(async (req) => {
    const v = validate(req.body ?? {});
    if (v.url) { const bad = await webhookUrlProblem(v.url); if (bad) throw new Error(bad); }
    const res = db.prepare(
      "INSERT INTO integration_webhooks (name, kind, url, secret, events_json, active) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(v.name, v.kind, v.url, v.secret, v.events_json, v.active);
    return { id: Number(res.lastInsertRowid) };
  }));

  r.put("/webhooks/:id", wrap(async (req) => {
    const h = getHook(Number(req.params.id));
    const v = validate(req.body ?? {}, h);
    if (v.url) { const bad = await webhookUrlProblem(v.url); if (bad) throw new Error(bad); }
    db.prepare("UPDATE integration_webhooks SET name=?, kind=?, url=?, secret=?, events_json=?, active=? WHERE id=?")
      .run(v.name, v.kind, v.url, v.secret, v.events_json, v.active, h.id);
    // Beim Ausschalten wartende Zustellungen verwerfen, damit später kein Stapel alter Ereignisse losgeht
    if (!v.active) {
      db.prepare("UPDATE integration_deliveries SET status='skipped', last_error='Webhook ausgeschaltet' WHERE webhook_id=? AND status='pending'")
        .run(h.id);
    }
  }));

  r.delete("/webhooks/:id", wrap((req) => {
    db.prepare("DELETE FROM integration_webhooks WHERE id = ?").run(Number(req.params.id));
  }));

  /** Schickt ein Beispiel-Ereignis (Webhook) bzw. prüft das Token (HubSpot, legt nichts an). */
  r.post("/webhooks/:id/test", wrap(async (req) => {
    const h = getHook(Number(req.params.id));
    const result = h.kind === "hubspot"
      ? await testHubspotToken(h.secret ?? "")
      : await send(h, samplePayload(
          EVENT_TYPES.includes(req.body?.event) ? (req.body.event as IntegrationEventType) : "replied"));
    if (!result.ok) throw new Error(result.error ?? "Der Test hat nicht geklappt. Bitte prüfe die Angaben und versuche es noch einmal.");
    return result;
  }));

  r.get("/deliveries", wrap((req) => db.prepare(
    `SELECT d.id, d.webhook_id, w.name AS webhook, d.event, d.status, d.attempts, d.last_error, d.response_code,
            d.created_at, d.sent_at, d.next_attempt_at, json_extract(d.payload_json, '$.contact.full_name') AS contact
     FROM integration_deliveries d LEFT JOIN integration_webhooks w ON w.id = d.webhook_id
     ORDER BY d.id DESC LIMIT ?`).all(Math.max(1, Math.min(Math.floor(num(req.query.limit) ?? 50), 500)))));

  r.post("/deliveries/:id/retry", wrap((req) => {
    const d = db.prepare(
      "SELECT w.active FROM integration_deliveries d JOIN integration_webhooks w ON w.id = d.webhook_id WHERE d.id = ?",
    ).get(Number(req.params.id)) as { active: number } | undefined;
    if (!d) throw new Error("Diese Sendung gibt es nicht mehr. Bitte lade die Seite neu.");
    if (!d.active) throw new Error("Diese Verbindung ist ausgeschaltet. Bitte schalte sie zuerst ein.");
    db.prepare("UPDATE integration_deliveries SET status='pending', attempts=0, next_attempt_at=datetime('now') WHERE id=?")
      .run(Number(req.params.id));
  }));

  /** Sofort prüfen statt auf den nächsten 30-Sekunden-Takt zu warten. */
  r.post("/run", wrap(() => runOnce()));

  return r;
}
