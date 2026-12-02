// Dauerlauf-Tests: Zeitraffer über 72 Stunden, Absturz beim Senden, Zeitumstellung, Ruhezustand.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { isWorkingTime, DEFAULT_LIMITS, dailyQuota } from "./limits.ts";
import { noteBeat, lastWake, __resetSleepWatch } from "./sleepwatch.ts";
import { withTimeout } from "./util.ts";

const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(path.join(tmpdir(), "outreach-dauerlauf-")); dirs.push(d); return d; };
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

test("Absturz mitten im Senden: nach dem Neustart wird nichts doppelt gesendet", () => {
  const dir = tmp();
  const run = (mode: string) => spawnSync(process.execPath, ["--import", "tsx", "src/dauerlauf/crash-child.ts", mode], {
    env: { ...process.env, DATA_DIR: dir }, encoding: "utf8",
  });
  const first = run("crash");
  assert.ok(first.signal === "SIGKILL" || first.status !== 0, "der erste Lauf bricht hart ab: " + first.stderr);
  const second = run("restart");
  assert.equal(second.status, 0, second.stderr);
  const lines = readFileSync(path.join(dir, "gesendet.log"), "utf8").trim().split("\n");
  assert.equal(lines.length, 1, "genau eine Nachricht, nicht zwei: " + lines.join(" / "));
  const e = JSON.parse(second.stdout.trim().split("\n").pop()!);
  assert.equal(e.state, "failed");
  assert.match(e.last_error, /Unklar/);
});

test("Zeitumstellung: Arbeitszeit und Tagesquote bleiben an beiden Umstellungstagen stimmig", () => {
  // Läuft in jeder Zeitzone; die Tage werden in Ortszeit des Rechners geprüft
  for (const [y, m, d] of [[2026, 2, 29], [2026, 9, 25], [2026, 2, 28], [2026, 9, 26]]) {
    let working = 0;
    const keys = new Set<number>();
    for (let min = 0; min < 24 * 60; min += 15) {
      const t = new Date(y, m, d, 0, min); // Ortszeit; an Umstellungstagen springt die Uhr
      if (t.getDate() !== d) continue;
      if (isWorkingTime({ ...DEFAULT_LIMITS, workingHours: { start: 9, end: 18, days: [0, 1, 2, 3, 4, 5, 6] } }, t)) working++;
      keys.add(dailyQuota(DEFAULT_LIMITS, "invite", t));
    }
    assert.ok(working >= 34 && working <= 36, `${y}-${m + 1}-${d}: 9 Stunden Arbeitszeit = 36 Viertelstunden, gezählt ${working}`);
    assert.equal(keys.size, 1, "die Tagesquote ändert sich über den Tag nicht");
  }
});

test("Ruhezustand wird erkannt und zählt als Lebenszeichen", () => {
  __resetSleepWatch(1_000_000);
  assert.equal(noteBeat(1_015_000), 0, "normaler Takt");
  assert.equal(lastWake(), 0);
  const gap = noteBeat(1_015_000 + 8 * 3600_000);
  assert.ok(gap >= 8 * 3600_000);
  assert.equal(lastWake(), 1_015_000 + 8 * 3600_000);
});

test("Hängende Postfach-Abfrage wird nach der Frist abgebrochen", async () => {
  await assert.rejects(withTimeout(new Promise(() => {}), 50, "Postfach"), /zu lange gebraucht/);
  assert.equal(await withTimeout(Promise.resolve(7), 50), 7);
});

test("72 Stunden im Zeitraffer: kein Speicherwachstum, keine doppelten Aktionen, Limits halten, Ruhezustand ohne Schub", { timeout: 280_000 }, async () => {
  const dir = tmp();
  const child = spawnSync(process.execPath, ["--import", "tsx", "src/dauerlauf/run.ts", "--hours", "72", "--contacts", "600", "--out", path.join(dir, "bericht.json")], {
    env: { ...process.env, DATA_DIR: "" }, encoding: "utf8", maxBuffer: 50 * 1024 * 1024,
  });
  assert.equal(child.status, 0, (child.stdout ?? "").slice(-1500) + (child.stderr ?? ""));
  const r = JSON.parse(readFileSync(path.join(dir, "bericht.json"), "utf8"));
  assert.deepEqual(r.sends.duplicates, []);
  assert.deepEqual(r.weeklyViolations, []);
  assert.ok(r.sends.total > 500, "es wurde wirklich gearbeitet: " + r.sends.total);
  const early = r.samples.filter((s: any) => s.hour >= 12 && s.hour <= 18);
  const late = r.samples.filter((s: any) => s.hour >= 66);
  const avg = (a: any[], k: string) => a.reduce((n, s) => n + s[k], 0) / a.length;
  assert.ok(avg(late, "heapMB") - avg(early, "heapMB") < 15, `Speicher wächst: ${avg(early, "heapMB")} -> ${avg(late, "heapMB")} MB`);
  assert.ok(Math.max(...r.samples.map((s: any) => s.walMB)) < 64, "Schreibprotokoll der Datenbank bleibt klein");
  assert.ok(r.log.kbPerDay < 2048, `Protokoll ${r.log.kbPerDay} KB pro Tag`);
  for (const w of r.afterWake) assert.ok(w.actionsInFirst30Min <= w.limit, `nach dem Aufwachen ${w.actionsInFirst30Min} Aktionen in 30 Min.`);
});
