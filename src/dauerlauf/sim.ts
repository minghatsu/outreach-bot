/**
 * Dauerlauf im Zeitraffer: Der Planer arbeitet mit Attrappen für LinkedIn und E-Mail (es geht nichts nach außen)
 * so, als lägen 72 Stunden hinter ihm. Die Zeit läuft nicht wirklich: Nach jedem Schritt werden alle Zeitstempel
 * in der Datenbank um die Schrittdauer in die Vergangenheit verschoben, die Uhr des Rechners bleibt unberührt.
 * Mittendrin liegt der Rechner einmal im Ruhezustand. Gemessen werden Speicher, Datenbank, Protokoll und doppelte Aktionen.
 *
 * Vor dem Import muss DATA_DIR auf einen Wegwerf-Ordner zeigen (sonst würde die echte Datenbank benutzt).
 */
import { statSync, existsSync } from "node:fs";
import path from "node:path";
import v8 from "node:v8";
import vm from "node:vm";

export interface SoakOptions {
  hours: number;
  contacts: number;
  /** Länge eines Zeitschritts in Minuten */
  stepMinutes?: number;
  /** Ruhezustand: (Stunde, Dauer in Stunden); der Rechner schläft, danach geht es weiter */
  sleeps?: { atHour: number; forHours: number }[];
  seed?: number;
}

export interface Sample { hour: number; heapMB: number; rssMB: number; dbMB: number; walMB: number; actions: number; active: number; logKB: number }
export interface SoakReport {
  options: Required<Omit<SoakOptions, "sleeps">> & { sleeps: { atHour: number; forHours: number }[] };
  samples: Sample[];
  sends: { total: number; duplicates: string[] };
  states: Record<string, number>;
  actionsByType: Record<string, number>;
  weeklyViolations: string[];
  afterWake: { hour: number; actionsInFirst30Min: number; limit: number }[];
  pauses: number;
  log: { lines: number; kbTotal: number; kbPerDay: number };
  wallSeconds: number;
}

/** Kleiner, wiederholbarer Zufall, damit zwei Läufe gleich ausgehen. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gc(): void {
  v8.setFlagsFromString("--expose-gc");
  (vm.runInNewContext("gc") as () => void)();
}

/** Im Zeitraffer arbeitet der Planer alle 30 Sekunden (echt: 1 bis 3 Minuten), damit in 72 Stunden alle Schritte vorkommen; gebremst wird dann nur durch die Limits. */
const PACE_MS = 30_000;

export async function runSoak(opts: SoakOptions): Promise<SoakReport> {
  const o = { stepMinutes: 0.5, seed: 42, sleeps: [{ atHour: 30, forHours: 10 }], ...opts };
  if (!/(\.test-data|tmp|dauerlauf)/i.test(process.env.DATA_DIR ?? "")) throw new Error("DATA_DIR muss ein Wegwerf-Ordner sein");
  process.env.MAIL_USER ||= "sascha@example.de";
  process.env.MAIL_PASSWORD ||= "x";
  process.env.MAIL_FROM_NAME ||= "Sascha";
  process.env.SENDER_COMPANY ||= "Muster GmbH";
  process.env.SENDER_ADDRESS ||= "Musterstraße 1, 12345 Musterstadt";

  const { db, setSetting, DATA_DIR } = await import("../db.ts");
  const li = await import("../linkedin.ts");
  const mail = await import("../email.ts");
  const engine = await import("../engine.ts");
  const { withAccount } = await import("../scope.ts");
  const { getLimits } = await import("../limits.ts");
  const rand = rng(o.seed);
  const wall0 = Date.now();

  // ---- Attrappen ----
  const sends: string[] = [];
  let pauses = 0;
  const roll = (url: string, text: string) => {
    const x = rand();
    if (x < 0.002) throw new Error("Seite nicht erreichbar (simuliert)");
    if (x < 0.004) { pauses++; return { kind: "pause" as const, detail: "Sicherheitsabfrage (simuliert)" }; }
    if (x < 0.04) return { kind: "fail" as const, detail: "Zeitüberschreitung (simuliert)" };
    sends.push(text); // nur was wirklich rausging
    return { kind: "done" as const };
  };
  li.__setLinkedInDriver({
    async visitProfile(u) { return { kind: "done" }; },
    async sendInvite(u, n) { return roll(u, `invite|${u}`); },
    async isConnected() { return { kind: "done", connected: rand() < 0.08 }; },
    async sendMessage(u, t) { return roll(u, `message|${u}|${t}`); },
    async hasReplied() { return rand() < 0.01; },
  });
  mail.__setTransportFactory(() => ({
    async sendMail(m: { to: string; subject: string }) { sends.push(`email|${m.to}|${m.subject}`); return {}; },
    async verify() { return true; },
    close() {},
  } as never));

  // ---- Daten ----
  setSetting("limits", {
    workingHours: { start: 0, end: 24, days: [0, 1, 2, 3, 4, 5, 6] },
    daily: { visit: 500, invite: 100, message: 200, email: 200, follow: 100, like: 100, endorse: 50, react: 100 },
    weekly: { visit: 2500, invite: 500, message: 1000, email: 1000, follow: 500, like: 500, endorse: 250, react: 500 },
    delayMinutes: { min: 1, max: 3 },
  });
  const ins = db.prepare("INSERT INTO contacts (first_name,last_name,company,position,linkedin_url,email) VALUES (?,?,?,?,?,?)");
  db.exec("BEGIN");
  for (let i = 0; i < o.contacts; i++) {
    ins.run(`Vorname${i}`, `Nachname${i}`, `Firma ${i % 80}`, "Leitung", i % 10 < 7 ? `https://www.linkedin.com/in/soak-${i}` : null, i % 2 === 0 ? `soak${i}@example.org` : null);
  }
  db.exec("COMMIT");
  const camp = (name: string, steps: unknown[]) => Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES (?,?)").run(name, JSON.stringify(steps)).lastInsertRowid);
  const c1 = camp("LinkedIn", [
    { type: "visit" }, { type: "invite", note: "Hallo {{first_name}}" }, { type: "wait_accept", maxDays: 3 },
    { type: "if", cond: "accepted", then: "next", else: "end" },
    { type: "message", text: "Nachricht A" }, { type: "wait", days: 1 }, { type: "message", text: "Nachricht B" },
  ]);
  const c2 = camp("E-Mail", [{ type: "email", subject: "Hallo", text: "Text 1" }, { type: "wait", days: 2 }, { type: "email", subject: "Nachfrage", text: "Text 2" }]);
  const enr = db.prepare("INSERT INTO enrollments (campaign_id, contact_id, next_run_at) VALUES (?,?,datetime('now','-1 minutes'))");
  db.exec("BEGIN");
  const all = db.prepare("SELECT id, linkedin_url, email FROM contacts").all() as { id: number; linkedin_url: string | null; email: string | null }[];
  for (const c of all) {
    if (c.linkedin_url) enr.run(c1, c.id);
    if (c.email && (c.id % 3 === 0 || !c.linkedin_url)) enr.run(c2, c.id); // ein Teil in beiden Kampagnen
  }
  db.exec("COMMIT");
  engine.resume();

  // ---- Zeitmaschine ----
  const timeCols: { t: string; c: string }[] = [];
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('actions','enrollments','contacts')").all() as { name: string }[]) {
    for (const col of db.prepare(`PRAGMA table_info(${name})`).all() as { name: string; type: string }[]) {
      if (/TEXT/i.test(col.type) && /(^at$|_at$|^next_run)/.test(col.name)) timeCols.push({ t: name, c: col.name });
    }
  }
  const shiftSql = timeCols.map(({ t, c }) => ({
    t, stmt: (sec: number) => db.exec(`UPDATE ${t} SET ${c} = datetime(${c}, '-${sec} seconds') WHERE ${c} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9] [0-9][0-9]:[0-9][0-9]:[0-9][0-9]'`),
  }));
  let elapsedMs = 0;
  const advance = (ms: number) => { for (const s of shiftSql) s.stmt(Math.round(ms / 1000)); elapsedMs += ms; };

  // ---- Protokoll mitzählen ----
  let logLines = 0, logBytes = 0;
  const orig = { log: console.log, warn: console.warn, error: console.error };
  for (const k of ["log", "warn", "error"] as const) {
    console[k] = (...a: unknown[]) => { logLines++; logBytes += a.map(String).join(" ").length + 1; };
  }

  const samples: Sample[] = [];
  const sample = (hour: number) => {
    gc();
    const m = process.memoryUsage();
    const f = (n: string) => { const p = path.join(DATA_DIR, n); return existsSync(p) ? statSync(p).size / 1048576 : 0; };
    samples.push({
      hour, heapMB: m.heapUsed / 1048576, rssMB: m.rss / 1048576, dbMB: f("outreach.db"), walMB: f("outreach.db-wal"),
      actions: Number((db.prepare("SELECT COUNT(*) n FROM actions").get() as { n: number }).n),
      active: Number((db.prepare("SELECT COUNT(*) n FROM enrollments WHERE state='active'").get() as { n: number }).n),
      logKB: logBytes / 1024,
    });
  };

  const afterWake: SoakReport["afterWake"] = [];
  const accounts = (db.prepare("SELECT id FROM accounts WHERE active = 1 ORDER BY id").all() as { id: number }[]).map((a) => a.id);
  const stepMs = o.stepMinutes * 60_000;
  const totalSteps = Math.round((o.hours * 3600_000) / stepMs);
  let nextTickAt = 0;
  let resumeAt = 0;
  let nextSample = 0;
  const sleepsLeft = [...o.sleeps].sort((a, b) => a.atHour - b.atHour);
  let wake: { hour: number; until: number; base: number } | null = null;
  const countActions = () => Number((db.prepare("SELECT COUNT(*) n FROM actions WHERE ok = 1").get() as { n: number }).n);

  try {
    sample(0);
    for (let i = 0; i < totalSteps; i++) {
      const hour = elapsedMs / 3600_000;
      // Rechner geht schlafen: die Zeit springt, der Planer macht nichts
      if (sleepsLeft.length && hour >= sleepsLeft[0].atHour) {
        const s = sleepsLeft.shift()!;
        advance(s.forHours * 3600_000);
        wake = { hour: elapsedMs / 3600_000, until: elapsedMs + 30 * 60_000, base: countActions() };
        i += Math.round((s.forHours * 3600_000) / stepMs);
        continue;
      }
      advance(stepMs);
      if (wake && elapsedMs >= wake.until) {
        const lim = getLimits();
        afterWake.push({ hour: wake.hour, actionsInFirst30Min: countActions() - wake.base, limit: Math.ceil(30 * 60_000 / PACE_MS) + 1 });
        wake = null;
      }
      if (resumeAt && elapsedMs >= resumeAt) { engine.resume(); resumeAt = 0; }
      if (elapsedMs >= nextTickAt) {
        for (const id of accounts) {
          // wie der echte Planer: kostenlose Schritte (Warten, Bedingung) sofort weiter, bei echten Aktionen Pause
          for (let k = 0; k < 400; k++) {
            const did = await withAccount(id, () => engine.tick());
            if (did) { nextTickAt = elapsedMs + PACE_MS; break; }
            if (!engine.lastTickWasFree()) break;
          }
        }
      }
      // Sicherheitsabfrage: Sascha löst sie nach einer Stunde, dann geht es weiter
      if (engine.isPaused().paused && !resumeAt) resumeAt = elapsedMs + 3600_000;
      if (elapsedMs / 3600_000 >= nextSample) { sample(nextSample); nextSample += 6; }
    }
    sample(o.hours);
  } finally {
    Object.assign(console, orig);
  }

  // ---- Auswertung ----
  const seen = new Set<string>();
  const dups: string[] = [];
  for (const k of sends) {
    // Einladungen und Nachrichten gehen an dieselbe Person nie zweimal mit demselben Text, E-Mails nie zweimal mit demselben Betreff
    if (/^(invite|message|email)\|/.test(k)) { if (seen.has(k)) dups.push(k); else seen.add(k); }
  }
  const states: Record<string, number> = {};
  for (const r of db.prepare("SELECT state, COUNT(*) n FROM enrollments GROUP BY state").all() as { state: string; n: number }[]) states[r.state] = Number(r.n);
  const actionsByType: Record<string, number> = {};
  for (const r of db.prepare("SELECT type, COUNT(*) n FROM actions WHERE ok = 1 GROUP BY type").all() as { type: string; n: number }[]) actionsByType[r.type] = Number(r.n);
  const lim = getLimits();
  const weeklyViolations: string[] = [];
  for (const [type, max] of Object.entries(lim.weekly)) {
    const rows = db.prepare("SELECT at FROM actions WHERE type = ? AND ok = 1 ORDER BY at").all(type) as { at: string }[];
    const ts = rows.map((r) => Date.parse(r.at.replace(" ", "T") + "Z"));
    for (let a = 0, b = 0; b < ts.length; b++) {
      while (ts[b] - ts[a] > 7 * 86400_000) a++;
      if (b - a + 1 > max) { weeklyViolations.push(`${type}: ${b - a + 1} in 7 Tagen (erlaubt ${max})`); break; }
    }
  }
  mail.__setTransportFactory(null);
  li.__setLinkedInDriver(null);
  return {
    options: { ...o, sleeps: o.sleeps }, samples, sends: { total: sends.length, duplicates: dups }, states, actionsByType, weeklyViolations,
    afterWake, pauses, log: { lines: logLines, kbTotal: logBytes / 1024, kbPerDay: logBytes / 1024 / (o.hours / 24) },
    wallSeconds: (Date.now() - wall0) / 1000,
  };
}
