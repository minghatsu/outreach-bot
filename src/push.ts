import express from "express";
import webpush from "web-push";
import { db, getSetting, setSetting } from "./db.ts";
import { NEUTRAL_HINT, NEUTRAL_TITLE, channelWanted, notifySettings } from "./notify.ts";
import { onNewInbound, type NewInbound } from "./events.ts";

/**
 * Benachrichtigungen aufs Handy (Web Push). Der PC schickt sie über den Push-Dienst des Handys
 * (Google, Apple, Mozilla); der Inhalt ist Ende-zu-Ende verschlüsselt und nur für das Handy lesbar.
 * Die Schlüssel (VAPID) entstehen beim ersten Start und bleiben in der Datenbank.
 */
db.exec(`
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  device TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

type Vapid = { publicKey: string; privateKey: string };
let vapid: Vapid | null = null;

function keys(): Vapid {
  if (vapid) return vapid;
  let v = getSetting<Vapid | null>("vapid", null);
  if (!v) {
    v = webpush.generateVAPIDKeys();
    setSetting("vapid", v);
  }
  vapid = v;
  return v;
}

/** Nur echte Push-Dienste zulassen, sonst könnte ein Eintrag den PC dazu bringen, beliebige Adressen aufzurufen. */
const PUSH_HOSTS = ["fcm.googleapis.com", "push.apple.com", "push.services.mozilla.com", "notify.windows.com", "push.microsoft.com"];
export function isPushEndpoint(u: unknown): u is string {
  if (typeof u !== "string" || u.length > 1000) return false;
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return false;
  return PUSH_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith("." + h));
}

interface Sub {
  endpoint: string;
  p256dh: string;
  auth: string;
}
const subs = () => db.prepare("SELECT endpoint, p256dh, auth FROM push_subscriptions").all() as unknown as Sub[];

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  /** Ersatz ohne Namen und Text, wenn die Vorschau abgeschaltet ist (Einstellungen > Benachrichtigungen) */
  neutral?: { title: string; body: string };
}

/** Schickt an alle angemeldeten Geräte. Geräte, die der Push-Dienst nicht mehr kennt, werden entfernt. */
export async function sendPush(p: PushPayload, send: typeof webpush.sendNotification = webpush.sendNotification): Promise<{ sent: number; failed: number }> {
  const list = subs();
  if (!list.length) return { sent: 0, failed: 0 };
  const k = keys();
  const { neutral, ...visible } = p;
  const shown = neutral && !notifySettings().showPreview ? { ...visible, ...neutral } : visible;
  const body = JSON.stringify({ ...shown, url: p.url ?? "/m/#nachrichten" });
  let sent = 0;
  let failed = 0;
  await Promise.all(
    list.map(async (s) => {
      try {
        await send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, {
          vapidDetails: { subject: "mailto:push@example.com", publicKey: k.publicKey, privateKey: k.privateKey },
          TTL: 6 * 3600,
          timeout: 15_000,
        });
        sent++;
      } catch (e) {
        failed++;
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").run(s.endpoint);
        else console.error(`Push fehlgeschlagen (${code ?? "kein Status"}): ${(e as Error).message}`);
      }
    }),
  );
  return { sent, failed };
}

// ---- Neue Nachrichten bündeln ----
const WINDOW_MS = 4000;
let pending: NewInbound[] = [];
let timer: NodeJS.Timeout | null = null;

export function pushPayloadFor(items: NewInbound[]): PushPayload {
  if (items.length === 1) {
    const e = items[0];
    return { title: `${e.name} · ${e.channel === "email" ? "E-Mail" : "LinkedIn"}`, body: e.preview, tag: `conv-${e.conversationId}`, neutral: { title: NEUTRAL_TITLE, body: NEUTRAL_HINT } };
  }
  const names = [...new Set(items.map((e) => e.name))];
  const shown = names.length <= 3
    ? names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} und ${names[names.length - 1]}`
    : `${names.slice(0, 3).join(", ")} und ${names.length - 3} weitere`;
  return { title: `${items.length} neue Nachrichten`, body: shown, tag: "inbox", neutral: { title: `${items.length} neue Nachrichten`, body: NEUTRAL_HINT } };
}

function flush() {
  timer = null;
  const items = pending;
  pending = [];
  if (!items.length || !subs().length) return;
  sendPush(pushPayloadFor(items)).catch((e) => console.error("Push:", (e as Error).message));
}

let started = false;
export function startPush(): void {
  if (started) return;
  started = true;
  onNewInbound((e) => {
    if (!subs().length || !channelWanted(e)) return;
    pending.push(e);
    timer ??= setTimeout(flush, WINDOW_MS);
    timer.unref?.();
  });
}

// ---- Schnittstelle für die Handy-App ----
export const pushRouter = express.Router();

pushRouter.get("/status", (_req, res) => {
  const n = (db.prepare("SELECT count(*) AS n FROM push_subscriptions").get() as { n: number }).n;
  res.json({ publicKey: keys().publicKey, devices: n });
});

pushRouter.post("/subscribe", (req, res) => {
  const s = req.body?.subscription;
  const endpoint = s?.endpoint;
  const p256dh = s?.keys?.p256dh;
  const auth = s?.keys?.auth;
  if (!isPushEndpoint(endpoint) || typeof p256dh !== "string" || typeof auth !== "string" || p256dh.length > 200 || auth.length > 100) {
    return res.status(400).json({ error: "Das Handy konnte nicht für Benachrichtigungen angemeldet werden. Bitte schalte sie in der App noch einmal ein." });
  }
  const count = (db.prepare("SELECT count(*) AS n FROM push_subscriptions").get() as { n: number }).n;
  const known = db.prepare("SELECT 1 FROM push_subscriptions WHERE endpoint = ?").get(endpoint);
  if (!known && count >= 20) return res.status(400).json({ error: "Es sind schon 20 Geräte für Benachrichtigungen angemeldet. Bitte melde ein altes Gerät ab." });
  const device = String(req.body?.device ?? "").slice(0, 80);
  db.prepare(
    `INSERT INTO push_subscriptions (endpoint, p256dh, auth, device) VALUES (?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device`,
  ).run(endpoint, p256dh, auth, device);
  res.json({ ok: true });
});

pushRouter.post("/unsubscribe", (req, res) => {
  if (typeof req.body?.endpoint === "string") db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").run(req.body.endpoint);
  res.json({ ok: true });
});

pushRouter.post("/test", async (_req, res) => {
  const r = await sendPush({ title: "Tria", body: "Benachrichtigungen funktionieren.", tag: "test", url: "/m/" });
  res.json(r);
});
