import "dotenv/config";
import { applyStoredKeys, keyStatus, saveKeys } from "./keys.ts";
// früh laden: merkt sich, ob schon Daten da waren, bevor andere Module etwas schreiben
import { APP_VERSION, updateNotice, markVersionSeen } from "./version.ts";
import express from "express";
import { importWaalaxy, isWaalaxyExport } from "./waalaxy.ts";
import { mergeDuplicates, startMerge } from "./merge.ts";
import { careRouter, startCare } from "./care.ts";
import { localOnly } from "./security.ts";
import { extensionRouter, installExtensionFiles, EXTENSION_DIR, extensionLastSeen, importStats } from "./extension/routes.ts";
import { compress } from "./compress.ts";
import { authRouter, remoteHosts, remotePort } from "./remote.ts";
import { protectionRouter, guardStatus, openInvites } from "./protection.ts";
import { mountWatchdog, startWatchdog } from "./watchdog.ts";
import { mobileRouter } from "./mobile/routes.ts";
import { pushRouter, startPush } from "./push.ts";
import { inboxRouter } from "./inbox/routes.ts";
import { totalUnread } from "./inbox/routes.ts";
import { linkedinCounts } from "./inbox/store.ts";
import { calendarRouter, startCalendar } from "./calendar/routes.ts";
import { startInboxSync } from "./inbox/sync.ts";
import { startScheduled } from "./inbox/scheduled.ts";
import path from "node:path";
import { db, getAccountSetting, setAccountSetting } from "./db.ts";
import { currentAccountId } from "./scope.ts";
import { eraseContact, exportContact, privacyRouter, startRetention } from "./privacy.ts";
import { teamAccess, teamRouter } from "./team.ts";
import { parseCsv, mapContact, applyMapping, rawField } from "./csv.ts";
import { recordBatch, lastBatch, undoLastImport, type Problem } from "./importlog.ts";
import { validateSteps, abStats } from "./sequences.ts";
import { DEFAULT_LIMITS, type LimitConfig, sanitizeLimits, getLimits, usage, dailyQuota, weeklyQuota } from "./limits.ts";
import { isPaused, loopBusy, pause, resume, startLoop, stopLoop } from "./engine.ts";
import { timingSafeEqual } from "node:crypto";
import * as li from "./linkedin.ts";
import * as mail from "./email.ts";
import { emailRouter } from "./email/routes.ts";
import { blocklistRouter } from "./blocklist/routes.ts";
import { matcher as blockMatcher } from "./blocklist/store.ts";
import { mailRouter } from "./mailclient/routes.ts";
import { startOutbox } from "./mailclient/outbox.ts";
import { startMailWatch } from "./mailclient/watch.ts";
import { startNotifications, notificationsAfter, lastNotificationId, notifySettings, saveNotifySettings } from "./notify.ts";
import type { ActionType } from "./types.ts";
import { integrationsRouter } from "./integrations/routes.ts";
import { finderRouter } from "./finder/routes.ts";
import { aiRouter } from "./ai/routes.ts";
import { designsRouter } from "./designs/routes.ts";
import { insightsRouter } from "./insights/routes.ts";
import { notesRouter } from "./notes.ts";
import { libraryRouter } from "./library.ts";
import { reportsRouter } from "./reports/routes.ts";
import { startReports } from "./reports/report.ts";
import { sleep } from "./util.ts";
import { startSleepWatch } from "./sleepwatch.ts";
import { captureProblems, problemsRouter } from "./problems.ts";
import { backupRouter } from "./backup/routes.ts";
import { runBackup, startBackup } from "./backup/backup.ts";
import { klartext, antwortFehler } from "./texte.ts";

const app = express();
// Schutz gegen fremde Webseiten (CSRF/DNS-Rebinding), gilt für alle Routen und Module
// Chrome-Erweiterung: eigene, strengere Prüfung (Token + fester Origin), deshalb vor localOnly
app.use(extensionRouter);
app.use(localOnly);
app.use(compress);
app.use(express.json({ limit: "5mb" }));
app.use(express.text({ type: "text/csv", limit: "10mb" }));
// Rollen und LinkedIn-Konto der Anfrage (nach dem Einlesen des Inhalts, damit alles im richtigen Konto läuft)
app.use(teamAccess);
app.use("/api/team", teamRouter);
// Login für den Zugriff vom Handy (docs/HANDY.md)
app.use("/api/auth", authRouter);
app.get("/api/extension/status", (_req, res) => res.json({ folder: EXTENSION_DIR(), lastSeen: extensionLastSeen() }));
// Daten für die Handy-Oberfläche (public/m/)
app.use("/api/m", mobileRouter);
app.use("/api/push", pushRouter);
startPush();
app.use("/api/inbox", inboxRouter);
app.use("/api/calendar", calendarRouter);
app.get("/handbuch.pdf", (_req, res) => res.sendFile(path.resolve("docs/HANDBUCH.pdf"), (e) => { if (e) res.status(404).end(); }));
app.use(express.static(path.resolve("public"), {
  // Schriften ändern sich nie: eine Woche im Browser behalten (Seiten, Skripte und Symbole werden weiter geprüft)
  setHeaders: (res, file) => {
    const rel = path.relative(path.resolve("public"), file).split(path.sep).join("/");
    if (rel.startsWith("ui/fonts/")) res.setHeader("Cache-Control", "public, max-age=604800");
  },
}));
app.use(emailRouter);
app.use(blocklistRouter);
app.use(mailRouter);
app.use(finderRouter);
// Eigene Designs (z. B. Freepik) aus dem Datenordner, siehe src/designs/routes.ts
app.use(designsRouter);
// Auswertungen und Warteschlange (nur lesend)
app.use(insightsRouter);
// Notizen je Kontakt und eigene Nachrichtenvorlagen (je LinkedIn-Konto getrennt)
app.use(notesRouter);
app.use(libraryRouter);
app.use(protectionRouter);
app.use(careRouter);
mountWatchdog(app, li.withSelfTestPages);
app.use(reportsRouter);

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

app.use("/api/integrations", integrationsRouter());
app.use("/api/ai", aiRouter);
// Tägliche Datensicherung und Wiederherstellen (nur am PC)
app.use("/api/privacy", privacyRouter);
app.use(problemsRouter);
app.use("/api/backup", backupRouter(() => void shutdown("Wiederherstellen aus Sicherung")));

// ---- Status ----
app.get("/api/status", wrap(async () => {
  const cfg = getLimits();
  const session = await li.sessionStatus().catch(() => ({ loggedIn: null }));
  const types: ActionType[] = ["visit", "invite", "message", "email", "follow", "like", "endorse"];
  return {
    pause: isPaused(),
    guard: guardStatus({ loggedIn: session.loggedIn }),
    limits: cfg,
    usage: Object.fromEntries(types.map((t) => [t, {
      ...usage(t, new Date(), cfg), dailyQuota: dailyQuota(cfg, t), weeklyQuota: weeklyQuota(cfg, t),
    }])),
    linkedinName: getAccountSetting("linkedinName", ""),
    unread: await totalUnread(),
    // echte LinkedIn-Zahlen aus der Inbox, nicht nur das, was Tria selbst gesendet hat
    linkedinReplied: linkedinCounts().replied,
    openInvites: openInvites(),
    accountId: currentAccountId(),
    version: APP_VERSION,
    updateNotice: updateNotice(),
    activeCampaigns: (db.prepare("SELECT COUNT(*) AS n FROM campaigns WHERE active = 1 AND account_id = ?").get(currentAccountId()) as { n: number }).n,
    enrollments: db.prepare("SELECT e.state, COUNT(*) AS n FROM enrollments e JOIN campaigns k ON k.id = e.campaign_id WHERE k.account_id = ? GROUP BY e.state").all(currentAccountId()),
    recent: db.prepare(
      `SELECT a.at, a.type, a.ok, a.detail, c.first_name, c.last_name FROM actions a
       LEFT JOIN contacts c ON c.id = a.contact_id WHERE a.account_id = ? ORDER BY a.id DESC LIMIT 30`).all(currentAccountId()),
  };
}));

app.post("/api/contacts/merge-duplicates", wrap((req) => mergeDuplicates(req.body?.dryRun === true)));
app.post("/api/pause", wrap(() => pause("Manuell pausiert")));
app.post("/api/app/seen-version", wrap(() => markVersionSeen()));
app.post("/api/resume", wrap(() => resume()));

app.post("/api/settings", wrap((req) => {
  const { limits, linkedinName } = req.body ?? {};
  if (limits && typeof limits === "object") {
    const cur = getLimits(), inc = limits as Partial<LimitConfig>;
    // Arbeitszeit über Mitternacht gibt es nicht: lieber klar ablehnen, als sie still zu kürzen
    const wh = { ...cur.workingHours, ...inc.workingHours };
    if (inc.workingHours && !(Number(wh.start) < Number(wh.end))) throw new Error("Die Arbeitszeit muss vor dem Ende beginnen. Über Mitternacht geht nicht: Wähle zum Beispiel 20 bis 24 Uhr und lege für die frühen Stunden einen eigenen Tag fest.");
    setAccountSetting("limits", sanitizeLimits({
      ...cur, ...inc,
      daily: { ...cur.daily, ...inc.daily }, weekly: { ...cur.weekly, ...inc.weekly },
      workingHours: { ...cur.workingHours, ...inc.workingHours }, delayMinutes: { ...cur.delayMinutes, ...inc.delayMinutes },
    }));
  }
  if (typeof linkedinName === "string") setAccountSetting("linkedinName", linkedinName.slice(0, 200));
}));
app.post("/api/settings/reset-limits", wrap(() => setAccountSetting("limits", DEFAULT_LIMITS)));
app.post("/api/settings/warmup", wrap((req) => {
  const requested = Number(req.body?.days ?? 7);
  const days = Number.isFinite(requested) ? Math.min(90, Math.max(1, Math.round(requested))) : 7;
  const until = new Date(Date.now() + days * 86400000);
  const key = `${until.getFullYear()}-${String(until.getMonth() + 1).padStart(2, "0")}-${String(until.getDate()).padStart(2, "0")}`;
  setAccountSetting("limits", { ...getLimits(), warmupUntil: key });
  return { warmupUntil: key };
}));

// ---- Kontakte ----
app.get("/api/import/sources", wrap(() => importStats()));
app.get("/api/contacts", wrap((req) => {
  const m = blockMatcher();
  // ?limit=N liefert nur die neuesten N (z. B. für Beispielkontakt im Editor), ohne Angabe bis zu 20.000
  const limit = Math.min(20000, Math.max(1, Math.floor(Number(req.query.limit)) || 20000));
  // Profilbild je Kontakt aus der jüngsten Unterhaltung: einmal gesammelt statt für jede Zeile einzeln gesucht (20.000 Kontakte: 440 → 170 ms)
  const rows = db.prepare(`SELECT k.*, a.avatar_url AS avatar_url
    FROM contacts k LEFT JOIN (SELECT contact_id, avatar_url, MAX(last_at) FROM inbox_conversations
      WHERE contact_id IS NOT NULL AND avatar_url IS NOT NULL AND avatar_url != '' GROUP BY contact_id) a ON a.contact_id = k.id
    WHERE k.account_id = ? ORDER BY k.id DESC LIMIT ?`).all(currentAccountId(), limit) as unknown as Record<string, unknown>[];
  // "blocked": Grund, warum dieser Kontakt nie angesprochen wird (Sperrliste, Abmeldung, Nicht kontaktieren)
  for (const r of rows) r.blocked = m(r as Parameters<typeof m>[0]) ?? "";
  return rows;
}));
// Nur die Anzahl (Startseite): spart das Laden der ganzen Liste
app.get("/api/contacts/count", wrap(() => ({ count: (db.prepare("SELECT COUNT(*) AS n FROM contacts WHERE account_id = ?").get(currentAccountId()) as { n: number }).n })));

const MAX_PROBLEMS = 1000;
app.get("/api/contacts/import/last", wrap(() => lastBatch(currentAccountId())));
app.post("/api/contacts/import/undo", wrap((req) => undoLastImport(currentAccountId(), req.body?.batch)));
app.post("/api/contacts/import", wrap((req) => {
  let rows = parseCsv(String(req.body ?? ""));
  // Eigene Spaltenzuordnung aus dem Import-Assistenten: {"first_name":"Spaltenname", …}
  let map: Record<string, unknown> | null = null;
  if (typeof req.query.map === "string") {
    try { map = JSON.parse(req.query.map); } catch { throw new Error("Die Zuordnung der Spalten passt nicht. Bitte ordne die Spalten beim Import noch einmal zu."); }
    if (!map || typeof map !== "object" || Array.isArray(map)) throw new Error("Die Zuordnung der Spalten passt nicht. Bitte ordne die Spalten beim Import noch einmal zu.");
  }
  const filename = typeof req.query.name === "string" ? req.query.name : "";
  const isBlocked = blockMatcher();
  const finish = (res: { createdIds: number[]; problems: Problem[]; skipped: number; updated: number }, source: "csv" | "waalaxy" = "csv") => {
    let batch = 0;
    try { batch = recordBatch(currentAccountId(), filename, res.createdIds, { updated: res.updated, skipped: res.skipped, source }); } catch (e) { console.error("Import-Protokoll nicht gespeichert", e); }
    return { batch, created: res.createdIds.length, problems: res.problems.slice(0, MAX_PROBLEMS), problemsTotal: res.problems.length };
  };
  if (!map && isWaalaxyExport(rows)) {
    const blocked = rows.filter((r) => isBlocked({ first_name: r.firstName, last_name: r.lastName, linkedin_url: r.linkedinUrl, email: r.linkedinEmail || r.proEmail, company: r.company_name, position: r.occupation, headline: r.job_title, tags: r.prospectList })).length;
    const { createdIds, problems, ...stats } = importWaalaxy(rows);
    return { ...stats, blocked, ...finish({ createdIds, problems, skipped: stats.skipped, updated: stats.updated }, "waalaxy") };
  }
  if (map) rows = applyMapping(rows, map);
  const ins = db.prepare(
    `INSERT INTO contacts (first_name, last_name, company, position, linkedin_url, email, account_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(linkedin_url) DO UPDATE SET
       email = COALESCE(NULLIF(excluded.email, ''), contacts.email),
       company = COALESCE(NULLIF(excluded.company, ''), contacts.company)
     WHERE contacts.account_id = excluded.account_id`);
  const accountId = currentAccountId();
  const findByEmail = db.prepare("SELECT id FROM contacts WHERE lower(email) = lower(?) AND account_id = ? LIMIT 1");
  const findByUrl = db.prepare("SELECT account_id FROM contacts WHERE linkedin_url = ?");
  const fillLinkedIn = db.prepare(
    "UPDATE contacts SET linkedin_url = COALESCE(linkedin_url, ?), company = COALESCE(NULLIF(company, ''), ?) WHERE id = ?");
  let foreign = 0;
  let n = 0;
  let skipped = 0;
  let blocked = 0;
  let updated = 0;
  const createdIds: number[] = [];
  const problems: Problem[] = [];
  // Alles in einem Zug: bei großen Listen viel schneller, und ein Abbruch lässt keine halbe Liste zurück
  db.exec("BEGIN");
  try {
  for (const [i, r] of rows.entries()) {
    const c = mapContact(r);
    const line = i + 2; // Zeile in der Datei (Zeile 1 ist die Kopfzeile)
    const rawUrl = rawField(r, "linkedin_url"), rawEmail = c.email;
    if (c.email && (c.email.length > 254 || !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(c.email))) c.email = ""; // Tippfehler nicht als Adresse übernehmen
    if (!c.linkedin_url && !c.email) {
      skipped++;
      const reasons = [rawUrl && "Die LinkedIn-Adresse ist kein Profil-Link", rawEmail && "Die E-Mail-Adresse sieht nicht richtig aus"].filter(Boolean);
      problems.push({ row: line, reason: reasons.join(" und ") || "Weder LinkedIn-Adresse noch E-Mail", skipped: true });
      continue;
    }
    if (rawEmail && !c.email) problems.push({ row: line, reason: "Die E-Mail-Adresse sieht nicht richtig aus und wurde weggelassen", skipped: false });
    if (rawUrl && !c.linkedin_url) problems.push({ row: line, reason: "Die LinkedIn-Adresse ist kein Profil-Link und wurde weggelassen", skipped: false });
    // Gesperrte kommen mit in die Liste (damit sie nicht erneut auftauchen), bekommen aber nie eine Ansprache
    if (isBlocked(c)) blocked++;
    const existing = c.email ? (findByEmail.get(c.email, accountId) as { id: number } | undefined) : undefined;
    if (existing) {
      // gleiche E-Mail schon vorhanden: nicht doppelt anlegen, nur ergänzen
      try {
        fillLinkedIn.run(c.linkedin_url || null, c.company, existing.id);
      } catch {
        // LinkedIn-Adresse gehört schon zu einem anderen Kontakt
      }
      updated++;
    } else {
      try {
        // Gehört die Person schon zu einem anderen LinkedIn-Konto, bleibt sie dort
        const owner = c.linkedin_url ? (findByUrl.get(c.linkedin_url) as { account_id: number } | undefined) : undefined;
        if (owner && owner.account_id !== accountId) { foreign++; problems.push({ row: line, reason: "Gehört schon zu einem anderen LinkedIn-Konto", skipped: true }); continue; }
        const res = ins.run(c.first_name, c.last_name, c.company, c.position, c.linkedin_url || null, c.email || null, accountId);
        if (owner) updated++; else createdIds.push(Number(res.lastInsertRowid));
        n++;
      } catch (e) {
        if (!/constraint/i.test((e as Error).message)) throw e; // echte Fehler nicht als „anderes Konto“ verstecken
        foreign++; // gleiche E-Mail-Adresse gehört zu einem anderen Konto
        problems.push({ row: line, reason: "Diese E-Mail-Adresse gehört schon zu einem anderen Konto", skipped: true });
      }
      continue;
    }
    n++;
  }
  db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return { imported: n, total: rows.length, otherAccount: foreign, skipped, blocked, ...finish({ createdIds, problems, skipped: skipped + foreign, updated }) };
}));

/** Kontaktkarte bearbeiten: nur bekannte Felder, mit Längengrenzen. */
const EDITABLE: Record<string, number> = { first_name: 100, last_name: 100, company: 200, position: 200, email: 200, phone: 50, region: 200, headline: 300, birthday: 40, gender: 20, tags: 300 };
app.patch("/api/contacts/:id", wrap((req) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || !db.prepare("SELECT 1 FROM contacts WHERE id = ? AND account_id = ?").get(id, currentAccountId())) throw new Error("Diesen Kontakt gibt es nicht mehr. Bitte lade die Seite neu.");
  const b = (req.body ?? {}) as Record<string, unknown>;
  const sets: string[] = [], args: (string | null)[] = [];
  for (const [k, max] of Object.entries(EDITABLE)) {
    if (!(k in b)) continue;
    const v = String(b[k] ?? "").trim();
    if (v.length > max) throw new Error(`Der Text im Feld „${k}“ ist zu lang. Bitte kürze ihn auf höchstens ${max} Zeichen.`);
    if (k === "email" && v) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw new Error("Die E-Mail-Adresse sieht nicht richtig aus. Bitte prüfe sie noch einmal.");
      if (db.prepare("SELECT 1 FROM contacts WHERE lower(email) = lower(?) AND id != ? AND account_id = ?").get(v, id, currentAccountId())) throw new Error("Diese E-Mail-Adresse gehört schon zu einem anderen Kontakt. Bitte führe die beiden unter Kontakte → Dubletten zusammen.");
    }
    // Tags einheitlich speichern: "a, b" ohne Leerstellen vor dem Komma und ohne Doppelte
    const val = k === "tags" ? [...new Set(v.split(",").map((t) => t.trim()).filter(Boolean))].join(", ") : v;
    sets.push(`${k} = ?`); args.push(k === "email" && !v ? null : val);
  }
  if ("status" in b) {
    const st = String(b.status ?? "");
    if (!["", "interested", "later_interested", "not_interested", "replied", "finalized"].includes(st)) throw new Error("Diesen Status gibt es nicht. Bitte wähle einen aus der Liste.");
    sets.push("status = ?"); args.push(st);
  }
  if ("do_not_contact" in b) { sets.push("do_not_contact = ?"); args.push(b.do_not_contact ? "1" : "0"); }
  if ("custom" in b) {
    if (!Array.isArray(b.custom) || b.custom.length > 20) throw new Error("Das sind zu viele eigene Felder. Bitte lösche ein altes, es sind höchstens 20 möglich.");
    const list = b.custom.map((x) => ({ name: String((x as { name?: unknown })?.name ?? "").trim().slice(0, 60), value: String((x as { value?: unknown })?.value ?? "").trim().slice(0, 500) })).filter((x) => x.name);
    sets.push("custom_json = ?"); args.push(JSON.stringify(list));
  }
  if (sets.length) db.prepare(`UPDATE contacts SET ${sets.join(", ")} WHERE id = ?`).run(...args, id);
  return db.prepare("SELECT * FROM contacts WHERE id = ?").get(id);
}));

// Löschen entfernt alles zum Kontakt (Unterhaltungen, Termine, Protokoll), siehe privacy.ts
app.delete("/api/contacts/:id", wrap((req) => {
  if (!eraseContact(Number(req.params.id), currentAccountId())) throw new Error("Diesen Kontakt gibt es nicht mehr. Bitte lade die Seite neu.");
}));

// Auskunft/Export aller Daten zu einem Kontakt als JSON-Datei
app.get("/api/contacts/:id/export", (req, res) => {
  const data = exportContact(Number(req.params.id), currentAccountId());
  if (!data) return res.status(404).json({ error: "Diesen Kontakt gibt es nicht mehr. Bitte lade die Seite neu." });
  res.setHeader("Content-Disposition", `attachment; filename="kontakt-${Number(req.params.id)}.json"`);
  res.setHeader("Cache-Control", "no-store");
  res.type("application/json").send(JSON.stringify(data, null, 2));
});

// ---- Kampagnen ----
app.get("/api/campaigns", wrap(() =>
  db.prepare(
    `SELECT k.*, (SELECT COUNT(*) FROM enrollments e WHERE e.campaign_id = k.id) AS enrolled,
            (SELECT COUNT(*) FROM enrollments e WHERE e.campaign_id = k.id AND e.state='replied') AS replied,
            (SELECT COUNT(*) FROM enrollments e WHERE e.campaign_id = k.id AND e.state='active') AS active_n,
            (SELECT COUNT(*) FROM enrollments e WHERE e.campaign_id = k.id AND e.state != 'active') AS finished_n
     FROM campaigns k WHERE k.account_id = ? ORDER BY id DESC`).all(currentAccountId())));

app.post("/api/campaigns", wrap((req) => {
  const { name: rawName, steps } = req.body ?? {};
  const name = typeof rawName === "string" || typeof rawName === "number" ? String(rawName).trim().slice(0, 200) : "";
  if (!name) throw new Error("Bitte gib einen Namen ein.");
  const r = db.prepare("INSERT INTO campaigns (name, steps_json, account_id) VALUES (?, ?, ?)").run(
    name, JSON.stringify(validateSteps(steps)), currentAccountId());
  return { id: Number(r.lastInsertRowid) };
}));

/** Kampagne des gewählten LinkedIn-Kontos; fremde Kampagnen gelten als nicht vorhanden. */
function ownCampaign(idParam: unknown): number {
  const id = Number(idParam);
  if (!Number.isInteger(id) || !db.prepare("SELECT 1 FROM campaigns WHERE id = ? AND account_id = ?").get(id, currentAccountId())) {
    throw new Error("Diese Kampagne gibt es nicht mehr. Bitte lade die Seite neu.");
  }
  return id;
}

/** Wer in welcher Kampagne steckt (schlank, für die Kontaktliste; ohne jede Zeile einzeln zu laden). */
app.get("/api/campaigns/members", wrap(() =>
  db.prepare(
    `SELECT e.campaign_id, e.contact_id, e.state FROM enrollments e
     JOIN campaigns k ON k.id = e.campaign_id WHERE k.account_id = ?`).all(currentAccountId())));

app.get("/api/campaigns/:id/ab", wrap((req) => abStats(ownCampaign(req.params.id))));

app.post("/api/campaigns/:id/active", wrap((req) => {
  db.prepare("UPDATE campaigns SET active = ? WHERE id = ?").run(req.body?.active ? 1 : 0, ownCampaign(req.params.id));
}));

app.post("/api/campaigns/:id/enroll", wrap((req) => {
  const campaignId = ownCampaign(req.params.id);
  // Nur Kontakte dieses LinkedIn-Kontos, nie die eines anderen
  const ids: number[] = req.body?.contactIds === "all"
    ? (db.prepare(
        `SELECT id FROM contacts WHERE account_id = ? AND id NOT IN (SELECT contact_id FROM enrollments WHERE campaign_id = ?)`,
      ).all(currentAccountId(), campaignId) as { id: number }[]).map((r) => r.id)
    : (Array.isArray(req.body?.contactIds) ? req.body.contactIds : []).filter((id: unknown) =>
        db.prepare("SELECT 1 FROM contacts WHERE id = ? AND account_id = ?").get(Number(id), currentAccountId()));
  const ins = db.prepare(
    `INSERT OR IGNORE INTO enrollments (campaign_id, contact_id, next_run_at)
     VALUES (?, ?, datetime('now', ? || ' minutes'))`);
  // Gesperrte (Sperrliste, Abmeldung, Nicht kontaktieren) kommen gar nicht erst in die Kampagne
  const isBlocked = blockMatcher();
  const getContact = db.prepare("SELECT * FROM contacts WHERE id = ?");
  let blocked = 0;
  let n = 0;
  // Eine Transaktion statt Einzelschreibzugriffen: 10.000 Kontakte in unter einer Sekunde
  db.exec("BEGIN");
  try {
    for (const id of ids) {
      if (isBlocked(getContact.get(id) as Parameters<typeof isBlocked>[0])) { blocked++; continue; }
      // Startzeitpunkte etwas streuen
      n += Number(ins.run(campaignId, id, String(Math.floor(Math.random() * 120))).changes);
    }
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
  return { enrolled: n, blocked };
}));

app.get("/api/campaigns/:id/enrollments", wrap((req) =>
  db.prepare(
    `SELECT e.*, c.first_name, c.last_name, c.company FROM enrollments e
     JOIN contacts c ON c.id = e.contact_id WHERE e.campaign_id = ? ORDER BY e.id`).all(ownCampaign(req.params.id))));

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
  console.log(`Tria wird beendet (${why})`);
  // Laufende LinkedIn- oder E-Mail-Aktion fertig werden lassen, damit sie gespeichert ist
  await stopLoop(60_000);
  // Browser schließen, damit das LinkedIn-Profil nicht gesperrt bleibt
  await Promise.race([li.closeAllBrowsers().catch(() => {}), sleep(10_000)]);
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("Strg+C"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

// Nur für das Windows-Programm: es setzt OB_SHUTDOWN_TOKEN beim Start und schickt ihn hier mit.
// Nie über den Handy-Zugang erreichbar.
const shutdownToken = process.env.OB_SHUTDOWN_TOKEN ?? "";
// Nur lokal und nur mit dem Token des Windows-Programms
function appAuthed(req: express.Request, res: express.Response): boolean {
  const given = Buffer.from(String(req.body?.token ?? ""));
  const want = Buffer.from(shutdownToken);
  if (res.locals.remote || want.length < 32 || given.length !== want.length || !timingSafeEqual(given, want)) {
    res.status(404).json({ error: "Das gibt es nicht mehr. Bitte lade die Seite neu." });
    return false;
  }
  return true;
}
// Windows-Programm holt neue Meldungen ab (Toast), gleicher Token wie beim Beenden
app.post("/api/app/notifications", async (req, res) => {
  if (!appAuthed(req, res)) return;
  const after = Number(req.body?.after);
  const unread = await totalUnread();
  res.json(Number.isFinite(after) && after > 0 ? { items: notificationsAfter(after), last: lastNotificationId(), unread } : { items: [], last: lastNotificationId(), unread });
});
// Vor einem Update: läuft gerade eine LinkedIn- oder E-Mail-Aktion?
app.post("/api/app/busy", (req, res) => {
  if (!appAuthed(req, res)) return;
  res.json({ busy: loopBusy() || li.browserBusy() });
});
// Vor einem Update: Datenbank sichern (bleibt als "-vorher"-Sicherung liegen)
app.post("/api/app/backup", async (req, res) => {
  if (!appAuthed(req, res)) return;
  try { res.json({ ok: true, name: (await runBackup("-vorher")).name }); }
  catch (e) { res.status(500).json({ ok: false, error: (e as Error).message }); }
});
app.get("/api/keys", wrap(() => keyStatus()));
app.post("/api/keys", wrap((req) => saveKeys(req.body ?? {})));
app.get("/api/notify/settings", wrap(() => notifySettings()));
app.post("/api/notify/settings", wrap((req) => saveNotifySettings(req.body ?? {})));
app.post("/api/app/shutdown", (req, res) => {
  if (!appAuthed(req, res)) return;
  // Erst die Antwort fertig senden, dann beenden
  res.on("finish", () => void shutdown("Programm beendet"));
  res.json({ ok: true });
});

// Kaputte Anfragen (z. B. ungültiges JSON, zu große Datei) bekommen eine kurze Antwort statt eines Stapelprotokolls
app.use((err: Error & { status?: number }, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) return next(err);
  const status = err.status && err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status === 500) console.error(err); // Ursache für die Fehlersuche im Protokoll behalten
  res.status(status).json({ error: status === 413 ? "Die Datei ist zu groß" : status < 500 ? antwortFehler(status) : "Interner Fehler" });
});

captureProblems();
applyStoredKeys();
const port = Number(process.env.PORT ?? 3000);
app.listen(port, "127.0.0.1", () => {
  console.log(`Tria läuft: http://localhost:${port}`);
  try { installExtensionFiles(port); } catch (e) { console.error("[Erweiterung]", (e as Error).message); }
  startSleepWatch();
  void startLoop();
  startInboxSync();
  startScheduled();
  startMerge();
  startCare();
  startCalendar();
  startOutbox();
  startMailWatch();
  startNotifications();
  startWatchdog(li.withSelfTestPages, async () => (await li.sessionStatus()).loggedIn);
  startBackup();
  startRetention();
  startReports();
});
// Zweiter Eingang nur für den Tailscale-Tunnel, mit Login (docs/HANDY.md)
if (remoteHosts().length) {
  const rport = remotePort();
  if (rport === port) throw new Error("Der Handy-Zugang braucht einen anderen Anschluss als der PC. Bitte ändere die Zahl für den Handy-Zugang.");
  app.listen(rport, "127.0.0.1", () => {
    console.log(`Zugriff vom Handy: https://${remoteHosts()[0]} (Tunnel auf Port ${rport})`);
  });
}
