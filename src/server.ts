import "dotenv/config";
import { applyStoredKeys, keyStatus, saveKeys } from "./keys.ts";
// früh laden: merkt sich, ob schon Daten da waren, bevor andere Module etwas schreiben
import { APP_VERSION, updateNotice, markVersionSeen } from "./version.ts";
import express from "express";
import { importWaalaxy, isWaalaxyExport } from "./waalaxy.ts";
import { mergeDuplicates, startMerge } from "./merge.ts";
import { localOnly } from "./security.ts";
import { extensionRouter, installExtensionFiles, EXTENSION_DIR, extensionLastSeen } from "./extension/routes.ts";
import { authRouter, remoteHosts, remotePort } from "./remote.ts";
import { protectionRouter, guardStatus } from "./protection.ts";
import { mobileRouter } from "./mobile/routes.ts";
import { pushRouter, startPush } from "./push.ts";
import { inboxRouter } from "./inbox/routes.ts";
import { calendarRouter, startCalendar } from "./calendar/routes.ts";
import { startInboxSync } from "./inbox/sync.ts";
import path from "node:path";
import { db, getSetting, setSetting } from "./db.ts";
import { parseCsv, mapContact } from "./csv.ts";
import { DEFAULT_LIMITS, getLimits, usage, dailyQuota, weeklyQuota } from "./limits.ts";
import { isPaused, pause, resume, startLoop, stopLoop } from "./engine.ts";
import { timingSafeEqual } from "node:crypto";
import * as li from "./linkedin.ts";
import * as mail from "./email.ts";
import { emailRouter } from "./email/routes.ts";
import { mailRouter } from "./mailclient/routes.ts";
import { startOutbox } from "./mailclient/outbox.ts";
import { startMailWatch } from "./mailclient/watch.ts";
import { startNotifications, notificationsAfter, lastNotificationId, notifySettings, saveNotifySettings } from "./notify.ts";
import type { ActionType, Step } from "./types.ts";
import { integrationsRouter } from "./integrations/routes.ts";
import { finderRouter } from "./finder/routes.ts";
import { aiRouter } from "./ai/routes.ts";
import { designsRouter } from "./designs/routes.ts";
import { insightsRouter } from "./insights/routes.ts";
import { reportsRouter } from "./reports/routes.ts";
import { startReports } from "./reports/report.ts";
import { sleep } from "./util.ts";
import { backupRouter } from "./backup/routes.ts";
import { startBackup } from "./backup/backup.ts";

const app = express();
// Schutz gegen fremde Webseiten (CSRF/DNS-Rebinding), gilt für alle Routen und Module
// Chrome-Erweiterung: eigene, strengere Prüfung (Token + fester Origin), deshalb vor localOnly
app.use(extensionRouter);
app.use(localOnly);
app.use(express.json({ limit: "5mb" }));
app.use(express.text({ type: "text/csv", limit: "10mb" }));
// Login für den Zugriff vom Handy (docs/HANDY.md)
app.use("/api/auth", authRouter);
app.get("/api/extension/status", (_req, res) => res.json({ folder: EXTENSION_DIR(), lastSeen: extensionLastSeen() }));
// Daten für die Handy-Oberfläche (public/m/)
app.use("/api/m", mobileRouter);
app.use("/api/push", pushRouter);
startPush();
app.use("/api/inbox", inboxRouter);
app.use("/api/calendar", calendarRouter);
app.use(express.static(path.resolve("public")));
app.use(emailRouter);
app.use(mailRouter);
app.use(finderRouter);
// Eigene Designs (z. B. Freepik) aus dem Datenordner, siehe src/designs/routes.ts
app.use(designsRouter);
// Auswertungen und Warteschlange (nur lesend)
app.use(insightsRouter);
app.use(protectionRouter);
app.use(reportsRouter);

const wrap =
  (fn: (req: express.Request, res: express.Response) => unknown) =>
  async (req: express.Request, res: express.Response) => {
    try {
      const out = await fn(req, res);
      if (!res.headersSent) res.json(out ?? { ok: true });
    } catch (e) {
      res.status(400).json({ error: (e as Error).message });
    }
  };

app.use("/api/integrations", integrationsRouter());
app.use("/api/ai", aiRouter);
// Tägliche Datensicherung und Wiederherstellen (nur am PC)
app.use("/api/backup", backupRouter(() => void shutdown("Wiederherstellen aus Sicherung")));

// ---- Status ----
app.get("/api/status", wrap(async () => {
  const cfg = getLimits();
  const session = await li.sessionStatus().catch(() => ({ loggedIn: null }));
  const types: ActionType[] = ["visit", "invite", "message", "email"];
  return {
    pause: isPaused(),
    guard: guardStatus({ loggedIn: session.loggedIn }),
    limits: cfg,
    usage: Object.fromEntries(types.map((t) => [t, {
      ...usage(t), dailyQuota: dailyQuota(cfg, t), weeklyQuota: weeklyQuota(cfg, t),
    }])),
    linkedinName: getSetting("linkedinName", ""),
    version: APP_VERSION,
    updateNotice: updateNotice(),
    activeCampaigns: (db.prepare("SELECT COUNT(*) AS n FROM campaigns WHERE active = 1").get() as { n: number }).n,
    enrollments: db.prepare("SELECT state, COUNT(*) AS n FROM enrollments GROUP BY state").all(),
    recent: db.prepare(
      `SELECT a.at, a.type, a.ok, a.detail, c.first_name, c.last_name FROM actions a
       LEFT JOIN contacts c ON c.id = a.contact_id ORDER BY a.id DESC LIMIT 30`).all(),
  };
}));

app.post("/api/contacts/merge-duplicates", wrap((req) => mergeDuplicates(req.body?.dryRun === true)));
app.post("/api/pause", wrap(() => pause("Manuell pausiert")));
app.post("/api/app/seen-version", wrap(() => markVersionSeen()));
app.post("/api/resume", wrap(() => resume()));

app.post("/api/settings", wrap((req) => {
  const { limits, linkedinName } = req.body ?? {};
  if (limits) setSetting("limits", { ...getLimits(), ...limits });
  if (typeof linkedinName === "string") setSetting("linkedinName", linkedinName);
}));
app.post("/api/settings/reset-limits", wrap(() => setSetting("limits", DEFAULT_LIMITS)));
app.post("/api/settings/warmup", wrap((req) => {
  const days = Number(req.body?.days ?? 7);
  const until = new Date(Date.now() + days * 86400000);
  const key = `${until.getFullYear()}-${String(until.getMonth() + 1).padStart(2, "0")}-${String(until.getDate()).padStart(2, "0")}`;
  setSetting("limits", { ...getLimits(), warmupUntil: key });
  return { warmupUntil: key };
}));

// ---- Kontakte ----
app.get("/api/contacts", wrap(() =>
  db.prepare(`SELECT k.*, (SELECT c.avatar_url FROM inbox_conversations c WHERE c.contact_id = k.id AND c.avatar_url IS NOT NULL AND c.avatar_url != '' ORDER BY c.last_at DESC LIMIT 1) AS avatar_url
    FROM contacts k ORDER BY k.id DESC LIMIT 20000`).all()));

app.post("/api/contacts/import", wrap((req) => {
  const rows = parseCsv(String(req.body ?? ""));
  if (isWaalaxyExport(rows)) return importWaalaxy(rows);
  const ins = db.prepare(
    `INSERT INTO contacts (first_name, last_name, company, position, linkedin_url, email)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(linkedin_url) DO UPDATE SET
       email = COALESCE(NULLIF(excluded.email, ''), contacts.email),
       company = COALESCE(NULLIF(excluded.company, ''), contacts.company)`);
  const findByEmail = db.prepare("SELECT id FROM contacts WHERE lower(email) = lower(?) LIMIT 1");
  const fillLinkedIn = db.prepare(
    "UPDATE contacts SET linkedin_url = COALESCE(linkedin_url, ?), company = COALESCE(NULLIF(company, ''), ?) WHERE id = ?");
  let n = 0;
  for (const r of rows) {
    const c = mapContact(r);
    if (!c.linkedin_url && !c.email) continue;
    const existing = c.email ? (findByEmail.get(c.email) as { id: number } | undefined) : undefined;
    if (existing) {
      // gleiche E-Mail schon vorhanden: nicht doppelt anlegen, nur ergänzen
      try {
        fillLinkedIn.run(c.linkedin_url || null, c.company, existing.id);
      } catch {
        // LinkedIn-URL gehört schon zu einem anderen Kontakt
      }
    } else {
      ins.run(c.first_name, c.last_name, c.company, c.position, c.linkedin_url || null, c.email || null);
    }
    n++;
  }
  return { imported: n, total: rows.length };
}));

/** Kontaktkarte bearbeiten: nur bekannte Felder, mit Längengrenzen. */
const EDITABLE: Record<string, number> = { first_name: 100, last_name: 100, company: 200, position: 200, email: 200, phone: 50, region: 200, headline: 300, birthday: 40, gender: 20, tags: 300 };
app.patch("/api/contacts/:id", wrap((req) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || !db.prepare("SELECT 1 FROM contacts WHERE id = ?").get(id)) throw new Error("Kontakt nicht gefunden");
  const b = (req.body ?? {}) as Record<string, unknown>;
  const sets: string[] = [], args: (string | null)[] = [];
  for (const [k, max] of Object.entries(EDITABLE)) {
    if (!(k in b)) continue;
    const v = String(b[k] ?? "").trim();
    if (v.length > max) throw new Error(`${k}: höchstens ${max} Zeichen`);
    if (k === "email" && v) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw new Error("Bitte eine gültige E-Mail-Adresse eingeben");
      if (db.prepare("SELECT 1 FROM contacts WHERE lower(email) = lower(?) AND id != ?").get(v, id)) throw new Error("Diese E-Mail-Adresse gehört schon zu einem anderen Kontakt");
    }
    // Tags einheitlich speichern: "a, b" ohne Leerstellen vor dem Komma und ohne Doppelte
    const val = k === "tags" ? [...new Set(v.split(",").map((t) => t.trim()).filter(Boolean))].join(", ") : v;
    sets.push(`${k} = ?`); args.push(k === "email" && !v ? null : val);
  }
  if ("status" in b) {
    const st = String(b.status ?? "");
    if (!["", "interested", "later_interested", "not_interested", "replied", "finalized"].includes(st)) throw new Error("Unbekannter Status");
    sets.push("status = ?"); args.push(st);
  }
  if ("do_not_contact" in b) { sets.push("do_not_contact = ?"); args.push(b.do_not_contact ? "1" : "0"); }
  if ("custom" in b) {
    if (!Array.isArray(b.custom) || b.custom.length > 20) throw new Error("Höchstens 20 eigene Felder");
    const list = b.custom.map((x) => ({ name: String((x as { name?: unknown })?.name ?? "").trim().slice(0, 60), value: String((x as { value?: unknown })?.value ?? "").trim().slice(0, 500) })).filter((x) => x.name);
    sets.push("custom_json = ?"); args.push(JSON.stringify(list));
  }
  if (sets.length) db.prepare(`UPDATE contacts SET ${sets.join(", ")} WHERE id = ?`).run(...args, id);
  return db.prepare("SELECT * FROM contacts WHERE id = ?").get(id);
}));

app.delete("/api/contacts/:id", wrap((req) => {
  db.prepare("DELETE FROM contacts WHERE id = ?").run(Number(req.params.id));
}));

// ---- Kampagnen ----
function validateSteps(steps: unknown): Step[] {
  if (!Array.isArray(steps) || steps.length === 0) throw new Error("Mindestens ein Schritt nötig");
  for (const s of steps as Step[]) {
    if (!["visit", "invite", "wait_accept", "message", "email", "wait"].includes(s.type)) {
      throw new Error(`Unbekannter Schritt: ${(s as { type: string }).type}`);
    }
    if (s.type === "invite" && s.note && s.note.length > 300) throw new Error("Einladungsnotiz max. 300 Zeichen");
  }
  return steps as Step[];
}

app.get("/api/campaigns", wrap(() =>
  db.prepare(
    `SELECT k.*, (SELECT COUNT(*) FROM enrollments e WHERE e.campaign_id = k.id) AS enrolled,
            (SELECT COUNT(*) FROM enrollments e WHERE e.campaign_id = k.id AND e.state='replied') AS replied,
            (SELECT COUNT(*) FROM enrollments e WHERE e.campaign_id = k.id AND e.state='active') AS active_n,
            (SELECT COUNT(*) FROM enrollments e WHERE e.campaign_id = k.id AND e.state != 'active') AS finished_n
     FROM campaigns k ORDER BY id DESC`).all()));

app.post("/api/campaigns", wrap((req) => {
  const { name, steps } = req.body ?? {};
  if (!name) throw new Error("Name fehlt");
  const r = db.prepare("INSERT INTO campaigns (name, steps_json) VALUES (?, ?)").run(
    name, JSON.stringify(validateSteps(steps)));
  return { id: Number(r.lastInsertRowid) };
}));

app.post("/api/campaigns/:id/active", wrap((req) => {
  db.prepare("UPDATE campaigns SET active = ? WHERE id = ?").run(req.body?.active ? 1 : 0, Number(req.params.id));
}));

app.post("/api/campaigns/:id/enroll", wrap((req) => {
  const ids: number[] = req.body?.contactIds === "all"
    ? (db.prepare(
        `SELECT id FROM contacts WHERE id NOT IN (SELECT contact_id FROM enrollments WHERE campaign_id = ?)`,
      ).all(Number(req.params.id)) as { id: number }[]).map((r) => r.id)
    : req.body?.contactIds ?? [];
  const ins = db.prepare(
    `INSERT OR IGNORE INTO enrollments (campaign_id, contact_id, next_run_at)
     VALUES (?, ?, datetime('now', ? || ' minutes'))`);
  let n = 0;
  for (const id of ids) {
    // Startzeitpunkte etwas streuen
    n += Number(ins.run(Number(req.params.id), id, String(Math.floor(Math.random() * 120))).changes);
  }
  return { enrolled: n };
}));

app.get("/api/campaigns/:id/enrollments", wrap((req) =>
  db.prepare(
    `SELECT e.*, c.first_name, c.last_name, c.company FROM enrollments e
     JOIN contacts c ON c.id = e.contact_id WHERE e.campaign_id = ? ORDER BY e.id`).all(Number(req.params.id))));

// ---- Verbindungen ----
app.post("/api/linkedin/login", wrap(() => li.openLogin()));
app.get("/api/linkedin/check", wrap(async () => ({ loggedIn: await li.isLoggedIn() })));
app.get("/api/linkedin/session", wrap(() => li.sessionStatus()));
app.post("/api/email/test", wrap(async () => {
  await mail.verifySmtp();
  return { ok: true };
}));

// ---- Sauberes Beenden (Windows-Programm "Beenden", Strg+C, Update) ----
let stopping = false;
async function shutdown(why: string) {
  if (stopping) return;
  stopping = true;
  console.log(`Outreach-Bot wird beendet (${why})`);
  // Laufende LinkedIn- oder E-Mail-Aktion fertig werden lassen, damit sie gespeichert ist
  await stopLoop(60_000);
  // Browser schließen, damit das LinkedIn-Profil nicht gesperrt bleibt
  await Promise.race([li.closeBrowser().catch(() => {}), sleep(10_000)]);
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("Strg+C"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

// Nur für das Windows-Programm: es setzt OB_SHUTDOWN_TOKEN beim Start und schickt ihn hier mit.
// Nie über den Handy-Zugang erreichbar.
const shutdownToken = process.env.OB_SHUTDOWN_TOKEN ?? "";
// Windows-Programm holt neue Meldungen ab (Toast), gleicher Token wie beim Beenden
app.post("/api/app/notifications", (req, res) => {
  const given = Buffer.from(String(req.body?.token ?? ""));
  const want = Buffer.from(shutdownToken);
  if (res.locals.remote || want.length < 32 || given.length !== want.length || !timingSafeEqual(given, want)) {
    return res.status(404).json({ error: "Nicht gefunden" });
  }
  const after = Number(req.body?.after);
  res.json(Number.isFinite(after) && after > 0 ? { items: notificationsAfter(after), last: lastNotificationId() } : { items: [], last: lastNotificationId() });
});
app.get("/api/keys", wrap(() => keyStatus()));
app.post("/api/keys", wrap((req) => saveKeys(req.body ?? {})));
app.get("/api/notify/settings", wrap(() => notifySettings()));
app.post("/api/notify/settings", wrap((req) => saveNotifySettings(req.body ?? {})));
app.post("/api/app/shutdown", (req, res) => {
  const given = Buffer.from(String(req.body?.token ?? ""));
  const want = Buffer.from(shutdownToken);
  if (res.locals.remote || want.length < 32 || given.length !== want.length || !timingSafeEqual(given, want)) {
    return res.status(404).json({ error: "Nicht gefunden" });
  }
  // Erst die Antwort fertig senden, dann beenden
  res.on("finish", () => void shutdown("Programm beendet"));
  res.json({ ok: true });
});

applyStoredKeys();
const port = Number(process.env.PORT ?? 3000);
app.listen(port, "127.0.0.1", () => {
  console.log(`Outreach-Bot läuft: http://localhost:${port}`);
  try { installExtensionFiles(port); } catch (e) { console.error("[Erweiterung]", (e as Error).message); }
  void startLoop();
  startInboxSync();
  startMerge();
  startCalendar();
  startOutbox();
  startMailWatch();
  startNotifications();
  startBackup();
  startReports();
});
// Zweiter Eingang nur für den Tailscale-Tunnel, mit Login (docs/HANDY.md)
if (remoteHosts().length) {
  const rport = remotePort();
  if (rport === port) throw new Error("REMOTE_PORT muss sich von PORT unterscheiden");
  app.listen(rport, "127.0.0.1", () => {
    console.log(`Zugriff vom Handy: https://${remoteHosts()[0]} (Tunnel auf Port ${rport})`);
  });
}
