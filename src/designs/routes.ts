import express from "express";
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync, createReadStream } from "node:fs";
import path from "node:path";
import { DATA_DIR, getSetting, setSetting } from "../db.ts";
import { klartext } from "../texte.ts";

/**
 * Eigene Designs (z. B. Gratis-Bilder von Freepik) für die leeren Seiten der Oberfläche.
 * Sie liegen im Datenordner unter "Eigene Designs" (übersteht Updates, nie im Repo, Lizenz).
 * Zuordnung über den Dateinamen: kontakte.png ersetzt das Bild auf der leeren Kontaktseite usw.
 * Schutz gegen fremde Webseiten übernimmt localOnly aus src/security.ts (in server.ts davor).
 */
export const DESIGNS_DIR = () => path.join(DATA_DIR, "Eigene Designs");

/** Platz in der Oberfläche (OB.art) → Dateiname ohne Endung, wie Sascha ihn vergibt. */
export const SLOTS = {
  campaign: { file: "kampagnen", label: "Kampagnen (noch keine Kampagne)" },
  contacts: { file: "kontakte", label: "Kontakte (noch keine Kontakte)" },
  done: { file: "erledigt", label: "Inbox und Lead-Finder (alles erledigt)" },
  activity: { file: "aktivitaet", label: "Übersicht (noch keine Aktionen)" },
  search: { file: "suche", label: "Suche (keine Treffer)" },
  inbox: { file: "antworten", label: "Antworten (noch keine Antworten)" },
} as const;
type Slot = keyof typeof SLOTS;

const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", svg: "image/svg+xml" };
const EXT_OF: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/svg+xml": "svg" };
const DEFAULT_CREDIT = "Illustrationen von Freepik";

/** "Aktivität.PNG" → "aktivitaet" */
const norm = (s: string) => s.normalize("NFC").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");

function ensureDir() {
  const dir = DESIGNS_DIR();
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Bilddateien im Ordner, zugeordnet zu ihren Plätzen (neueste Datei gewinnt bei Doppelungen). */
export function listDesigns(): Partial<Record<Slot, string>> {
  const dir = ensureDir();
  const out: Partial<Record<Slot, { name: string; t: number }>> = {};
  for (const name of readdirSync(dir)) {
    const m = /^(.+)\.([a-z0-9]+)$/i.exec(name);
    if (!m || !TYPES[m[2].toLowerCase()]) continue;
    const slot = (Object.keys(SLOTS) as Slot[]).find((k) => SLOTS[k].file === norm(m[1]).trim());
    if (!slot) continue;
    let t = 0;
    try { const st = statSync(path.join(dir, name)); if (!st.isFile()) continue; t = st.mtimeMs; } catch { continue; }
    if (!out[slot] || out[slot]!.t < t) out[slot] = { name, t };
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, `${encodeURIComponent(v!.name)}?v=${Math.round(v!.t)}`]));
}

function removeSlot(slot: Slot) {
  const dir = ensureDir();
  for (const name of readdirSync(dir)) {
    const m = /^(.+)\.([a-z0-9]+)$/i.exec(name);
    if (m && TYPES[m[2].toLowerCase()] && norm(m[1]).trim() === SLOTS[slot].file) rmSync(path.join(dir, name), { force: true });
  }
}

const isSlot = (s: string): s is Slot => Object.hasOwn(SLOTS, s);
const credit = () => getSetting("designCredit", DEFAULT_CREDIT) as string;

export const designsRouter = express.Router();

const wrap =
  (fn: (req: express.Request) => unknown) =>
  async (req: express.Request, res: express.Response) => {
    try { res.json((await fn(req)) ?? { ok: true }); }
    catch (e) { res.status(400).json({ error: klartext(e) }); }
  };

designsRouter.get("/api/designs", wrap(() => {
  const files = listDesigns();
  return {
    files,
    slots: Object.fromEntries(Object.entries(SLOTS).map(([k, v]) => [k, { ...v, url: files[k as Slot] ? `/eigene-designs/${files[k as Slot]}` : null }])),
    // Namensnennung nur, wenn wirklich eigene Bilder da sind (verlangt die kostenlose Freepik-Lizenz)
    credit: Object.keys(files).length ? credit() : "",
    creditSetting: credit(),
    folder: DESIGNS_DIR(),
  };
}));

/** Bild für einen Platz hochladen; Body ist die Bilddatei selbst. */
designsRouter.post("/api/designs/:slot",
  express.raw({ type: Object.keys(EXT_OF), limit: "8mb" }),
  wrap((req) => {
    const slot = String(req.params.slot);
    if (!isSlot(slot)) throw new Error("Für diesen Platz gibt es kein Bild. Bitte wähle einen Platz aus der Liste.");
    const type = (req.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    const ext = EXT_OF[type];
    if (!ext || !Buffer.isBuffer(req.body) || !req.body.length) throw new Error("Das war keine Bilddatei. Bitte wähle ein Bild als PNG, JPG, WebP oder SVG.");
    removeSlot(slot);
    writeFileSync(path.join(ensureDir(), `${SLOTS[slot].file}.${ext}`), req.body);
    return { ok: true, files: listDesigns() };
  }));

designsRouter.delete("/api/designs/:slot", wrap((req) => {
  const slot = String(req.params.slot);
  if (!isSlot(slot)) throw new Error("Für diesen Platz gibt es kein Bild. Bitte wähle einen Platz aus der Liste.");
  removeSlot(slot);
  return { ok: true };
}));

designsRouter.post("/api/designs-credit", wrap((req) => {
  const text = String(req.body?.credit ?? "").trim().slice(0, 120);
  setSetting("designCredit", text || DEFAULT_CREDIT);
  return { ok: true };
}));

/** Ordner im Windows-Explorer öffnen (nur am PC selbst, nicht vom Handy). */
designsRouter.post("/api/designs-open", (req, res) => {
  if (res.locals.remote) return res.status(403).json({ error: "Das geht nur am PC. Bitte öffne die Einstellungen dort." });
  const dir = ensureDir();
  if (process.platform !== "win32") return res.json({ ok: false, folder: dir });
  const p = spawn("explorer.exe", [dir], { detached: true, stdio: "ignore", windowsHide: false });
  p.on("error", () => {});
  p.unref();
  res.json({ ok: true, folder: dir });
});

/** Bilder ausliefern; SVG ohne Skripte (falls jemand die Datei direkt öffnet). */
designsRouter.get("/eigene-designs/:name", (req, res) => {
  const name = String(req.params.name);
  const m = /^[^/\\]+\.([a-z0-9]+)$/i.exec(name);
  const type = m && TYPES[m[1].toLowerCase()];
  if (!type || name.startsWith(".")) return res.status(404).end();
  const file = path.join(DESIGNS_DIR(), name);
  if (path.dirname(file) !== DESIGNS_DIR()) return res.status(404).end();
  try { if (!statSync(file).isFile()) return res.status(404).end(); } catch { return res.status(404).end(); }
  res.setHeader("Content-Type", type);
  res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox");
  res.setHeader("Cache-Control", "no-cache");
  createReadStream(file).pipe(res);
});
