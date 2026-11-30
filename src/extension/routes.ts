import express from "express";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DATA_DIR, db, getSetting, setSetting } from "../db.ts";
import { normalizeLinkedInUrl } from "../csv.ts";
import { isLocalHost, hostOf, remotePort } from "../remote.ts";
import { parseProfileText } from "../inbox/profile.ts";
import { APP_VERSION } from "../version.ts";
import { parseCardText, splitName } from "./parse.ts";

/**
 * Schnittstelle für die Chrome-Erweiterung (Ordner extension/).
 * Sie wird VOR localOnly eingebunden, weil Anfragen der Erweiterung einen Origin "chrome-extension://…" haben,
 * den localOnly bei schreibenden Anfragen ablehnt. Dafür gilt hier strenger:
 * nur lokaler Port und Host, nur der fest eingetragene Erweiterungs-Origin, immer das Kopplungs-Token.
 */
export const EXTENSION_ID = "manhilnlhjnhfngllganecdlfomfbcdl";
export const EXTENSION_ORIGIN = `chrome-extension://${EXTENSION_ID}`;
export const EXTENSION_DIR = () => path.join(DATA_DIR, "chrome-extension");

try { db.exec("ALTER TABLE contacts ADD COLUMN avatar_url TEXT NOT NULL DEFAULT ''"); } catch { /* Spalte gibt es schon */ }

export function extensionToken(): string {
  let t = getSetting<string>("extToken", "");
  if (!t) { t = randomBytes(32).toString("hex"); setSetting("extToken", t); }
  return t;
}

function tokenOk(header: string | undefined): boolean {
  const m = /^Bearer (\S+)$/.exec(header ?? "");
  if (!m) return false;
  const a = Buffer.from(m[1]), b = Buffer.from(extensionToken());
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Erweiterung in den Datenordner kopieren (mit Token und Port), damit Chrome sie von dort laden kann. */
export function installExtensionFiles(port: number): string | null {
  const src = path.resolve("extension");
  if (!existsSync(path.join(src, "manifest.json"))) return null;
  const dest = EXTENSION_DIR();
  mkdirSync(dest, { recursive: true });
  cpSync(src, dest, { recursive: true, force: true });
  rmSync(path.join(dest, "config.js"), { force: true });
  writeFileSync(path.join(dest, "config.js"),
    `// Wird vom Bot erzeugt, nicht ändern\nself.BOT_CONFIG = ${JSON.stringify({ port, token: extensionToken() })};\n`);
  return dest;
}

export function extensionVersion(): string {
  try { return JSON.parse(readFileSync(path.resolve("extension/manifest.json"), "utf8")).version; } catch { return ""; }
}

export const extensionRouter = express.Router();

extensionRouter.use("/api/ext", (req, res, next) => {
  if (remotePort() === req.socket.localPort || !isLocalHost(hostOf(req))) return res.status(403).send("Nur lokal erlaubt");
  const origin = req.get("origin");
  // Chrome sendet bei GET-Anfragen aus Erweiterungen oft keinen Origin: dann zählt das Token (Host ist oben geprüft),
  // schreibende Anfragen brauchen immer den festen Erweiterungs-Origin
  if (origin ? origin !== EXTENSION_ORIGIN : req.method !== "GET") return res.status(403).json({ error: "Nur für die Chrome-Erweiterung" });
  res.setHeader("Access-Control-Allow-Origin", EXTENSION_ORIGIN);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (!tokenOk(req.get("authorization"))) return res.status(401).json({ error: "Nicht gekoppelt" });
  if (req.method === "POST" && !/^application\/json/i.test(req.get("content-type") ?? "")) return res.status(415).json({ error: "Ungültiger Inhaltstyp" });
  next();
}, express.json({ limit: "2mb" }));

const wrap =
  (fn: (req: express.Request) => unknown) =>
  (req: express.Request, res: express.Response) => {
    try { res.json(fn(req) ?? { ok: true }); }
    catch (e) { res.status(400).json({ error: (e as Error).message }); }
  };

type ContactRow = {
  id: number; first_name: string; last_name: string; company: string; position: string; linkedin_url: string | null;
  email: string | null; region: string; headline: string; tags: string; avatar_url: string; phone: string;
};

function cardOf(c: ContactRow) {
  const enr = db.prepare(
    `SELECT k.id AS campaignId, k.name AS campaign, e.state, e.step_index AS step
     FROM enrollments e JOIN campaigns k ON k.id = e.campaign_id WHERE e.contact_id = ? ORDER BY e.id DESC`).all(c.id);
  const last = db.prepare("SELECT type, ok, at FROM actions WHERE contact_id = ? ORDER BY id DESC LIMIT 1").get(c.id);
  return {
    id: c.id, name: `${c.first_name} ${c.last_name}`.trim(), position: c.position, company: c.company, region: c.region,
    headline: c.headline, email: c.email ?? "", phone: c.phone, tags: c.tags, avatarUrl: c.avatar_url,
    campaigns: enr, lastAction: last ?? null,
  };
}

export const extensionLastSeen = () => getSetting<string>("extLastSeen", "");

extensionRouter.get("/api/ext/ping", wrap(() => {
  setSetting("extLastSeen", new Date().toISOString());
  return { ok: true, app: "outreach-bot", version: APP_VERSION, extension: extensionVersion() };
}));

/** Listen = Tags der Kontakte, mit Anzahl, größte zuerst. */
function listsOf(): { name: string; n: number }[] {
  const count = new Map<string, number>();
  for (const r of db.prepare("SELECT tags FROM contacts WHERE tags != ''").all() as { tags: string }[]) {
    for (const t of r.tags.split(",").map((x) => x.trim()).filter(Boolean)) count.set(t, (count.get(t) ?? 0) + 1);
  }
  return [...count].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n).slice(0, 100);
}

extensionRouter.get("/api/ext/campaigns", wrap(() => ({
  campaigns: db.prepare("SELECT id, name FROM campaigns WHERE active = 1 ORDER BY id DESC").all(),
  lists: listsOf(),
})));

/** Bekannte Kontakte zu Profil-Adressen (und, falls keine Adresse da ist, zu einem Namen) nachschlagen. */
extensionRouter.post("/api/ext/lookup", wrap((req) => {
  const urls: unknown[] = Array.isArray(req.body?.urls) ? req.body.urls.slice(0, 200) : [];
  const found: Record<string, unknown> = {};
  const byUrl = db.prepare("SELECT * FROM contacts WHERE linkedin_url = ?");
  for (const u of urls) {
    const n = normalizeLinkedInUrl(String(u));
    if (!n || found[n]) continue;
    const c = byUrl.get(n) as ContactRow | undefined;
    if (c) found[n] = cardOf(c);
  }
  let byName: unknown = null;
  const name = String(req.body?.name ?? "").trim().slice(0, 150);
  if (name && !urls.length) {
    const rows = db.prepare("SELECT * FROM contacts WHERE lower(trim(first_name || ' ' || last_name)) = lower(?) LIMIT 2").all(name) as ContactRow[];
    if (rows.length === 1) byName = cardOf(rows[0]);
  }
  return { found, byName };
}));

const FIELD_MAX = { headline: 300, region: 200, company: 200, position: 200 } as const;
const clip = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/**
 * Profile aus LinkedIn übernehmen. Jedes Profil bringt entweder "text" (ganze Profilseite) oder "card" (Eintrag aus einer Liste).
 * Vorhandene Angaben werden nicht überschrieben, nur leere gefüllt.
 */
extensionRouter.post("/api/ext/import", wrap((req) => {
  const profiles: unknown[] = Array.isArray(req.body?.profiles) ? req.body.profiles : [];
  if (profiles.length > 200) throw new Error("Höchstens 200 Profile auf einmal");
  const campaignId = req.body?.campaignId == null ? null : Number(req.body.campaignId);
  if (campaignId != null && !db.prepare("SELECT 1 FROM campaigns WHERE id = ?").get(campaignId)) throw new Error("Kampagne nicht gefunden");
  const tags = clip(req.body?.tags, 100).split(",").map((t) => t.trim()).filter(Boolean);

  const findOne = db.prepare("SELECT * FROM contacts WHERE linkedin_url = ?");
  const ins = db.prepare(
    `INSERT INTO contacts (first_name, last_name, company, position, linkedin_url, headline, region, avatar_url, tags, enriched_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const enrollStmt = db.prepare(
    `INSERT OR IGNORE INTO enrollments (campaign_id, contact_id, next_run_at) VALUES (?, ?, datetime('now', ? || ' minutes'))`);
  let created = 0, updated = 0, enrolled = 0, skipped = 0;
  const cards: unknown[] = [];

  db.exec("BEGIN");
  try {
    for (const raw of profiles) {
      const p = (raw ?? {}) as Record<string, unknown>;
      const url = normalizeLinkedInUrl(String(p.url ?? ""));
      if (!url) { skipped++; continue; }
      const full = clip(p.name, 150).replace(/\s*[•·].*$/, "").trim();
      const parsed = typeof p.text === "string" && p.text
        ? parseProfileText(String(p.text).slice(0, 12000), full)
        : parseCardText(String(p.card ?? "").slice(0, 2000), full);
      const nm = splitName(full);
      const avatar = /^https:\/\/[^\s]+$/.test(String(p.avatarUrl ?? "")) ? String(p.avatarUrl).slice(0, 1000) : "";
      const data = {
        headline: clip(parsed.headline, FIELD_MAX.headline), region: clip(parsed.region, FIELD_MAX.region),
        company: clip(parsed.company, FIELD_MAX.company), position: clip(parsed.position, FIELD_MAX.position),
      };
      let c = findOne.get(url) as ContactRow | undefined;
      if (!c) {
        if (!nm.first && !nm.last) { skipped++; continue; }
        ins.run(nm.first, nm.last, data.company, data.position, url, data.headline, data.region, avatar, tags.join(", "),
          typeof p.text === "string" && p.text ? new Date().toISOString().replace("T", " ").slice(0, 19) : "");
        created++;
        c = findOne.get(url) as ContactRow;
      } else {
        const mergedTags = [...new Set([...c.tags.split(",").map((t) => t.trim()).filter(Boolean), ...tags])].join(", ");
        db.prepare(
          `UPDATE contacts SET
             first_name = CASE WHEN first_name = '' THEN ? ELSE first_name END,
             last_name = CASE WHEN last_name = '' THEN ? ELSE last_name END,
             headline = CASE WHEN headline = '' THEN ? ELSE headline END,
             region = CASE WHEN region = '' THEN ? ELSE region END,
             company = CASE WHEN company = '' THEN ? ELSE company END,
             position = CASE WHEN position = '' THEN ? ELSE position END,
             avatar_url = CASE WHEN avatar_url = '' THEN ? ELSE avatar_url END,
             tags = ? WHERE id = ?`,
        ).run(nm.first, nm.last, data.headline, data.region, data.company, data.position, avatar, mergedTags, c.id);
        updated++;
        c = findOne.get(url) as ContactRow;
      }
      if (campaignId != null) {
        enrolled += Number(enrollStmt.run(campaignId, c.id, String(Math.floor(Math.random() * 120))).changes);
      }
      cards.push(cardOf(c));
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return { created, updated, enrolled, skipped, cards };
}));
