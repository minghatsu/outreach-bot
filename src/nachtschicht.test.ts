/**
 * Arbeitszeiten über Mitternacht (Schritt 44).
 * Regel: Liegt das Ende vor dem Anfang (z. B. 20–3 Uhr), ist es eine Nachtschicht. Als Arbeitstag zählt der Tag,
 * an dem sie beginnt, und das Tageslimit gilt für die ganze Schicht (der „Limit-Tag“ wechselt zur Endzeit, nicht um 0 Uhr).
 * Geprüft wird nichts echt: es werden nur Zahlen in einer Testdatenbank gezählt.
 */
process.env.TZ = "Europe/Berlin"; // Zeitumstellung 29.3. und 25.10. wird mitgeprüft
import { test } from "node:test";
import assert from "node:assert/strict";
import { db, setAccountSetting } from "./db.ts";
import * as limits from "./limits.ts";
import { limitDayKey, sanitizeLimits, isWorkingTime, limitDayStart, dailyQuota, weeklyQuota, canDo, toSqlUtc, usage } from "./limits.ts";
import * as protection from "./protection.ts";
import { sentTodayBy } from "./email/store.ts";

/** Fester Zufall (Mulberry32), damit ein Fehlfall mit seiner Startzahl genau wiederholt werden kann. */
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

const night = (start: number, end: number, days: number[]) => sanitizeLimits({ workingHours: { start, end, days } });
const iso = (d: Date) => toSqlUtc(d);

test("Nachtschicht: 20–3 Uhr gilt am Abend und nach Mitternacht, aber nur für den Starttag", () => {
  const cfg = night(20, 3, [1]); // Montag
  const at = (day: number, h: number, m = 0) => new Date(2026, 10, day, h, m); // 30.11. = Montag, 31 = 1.12. (Dienstag)
  assert.equal(isWorkingTime(cfg, at(30, 19, 59)), false);
  assert.equal(isWorkingTime(cfg, at(30, 20)), true);
  assert.equal(isWorkingTime(cfg, at(30, 23, 59)), true);
  assert.equal(isWorkingTime(cfg, at(31, 0)), true, "Dienstag 0 Uhr gehört noch zur Montagsschicht");
  assert.equal(isWorkingTime(cfg, at(31, 2, 59)), true);
  assert.equal(isWorkingTime(cfg, at(31, 3)), false, "Ende zählt nicht mehr dazu");
  assert.equal(isWorkingTime(cfg, at(31, 20)), false, "Dienstagabend ist kein Arbeitstag");
  assert.equal(isWorkingTime(cfg, at(30, 2)), false, "Montag früh gehört zur Sonntagsschicht, Sonntag ist kein Arbeitstag");
});

test("Nachtschicht: der Limit-Tag wechselt zur Endzeit und nie mitten in der Schicht", () => {
  const cfg = night(20, 3, [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(iso(limitDayStart(cfg, new Date(2026, 11, 1, 23, 0))), iso(new Date(2026, 11, 1, 3, 0)));
  assert.equal(iso(limitDayStart(cfg, new Date(2026, 11, 2, 1, 0))), iso(new Date(2026, 11, 1, 3, 0)), "nach Mitternacht noch derselbe Limit-Tag");
  assert.equal(iso(limitDayStart(cfg, new Date(2026, 11, 2, 3, 0))), iso(new Date(2026, 11, 2, 3, 0)));
  const normal = night(9, 18, [1]);
  assert.equal(iso(limitDayStart(normal, new Date(2026, 11, 2, 1, 0))), iso(new Date(2026, 11, 2, 0, 0)), "normale Zeiten wie bisher ab Mitternacht");
});

test("Nachtschicht: Tageslimit gilt über Mitternacht hinweg (kein zweites Kontingent um 0 Uhr)", () => {
  db.exec("DELETE FROM actions");
  setAccountSetting("limits", { workingHours: { start: 20, end: 3, days: [0, 1, 2, 3, 4, 5, 6] }, daily: { message: 3 }, weekly: { message: 100 } });
  const cfg = limits.getLimits();
  const quota = dailyQuota(cfg, "message", new Date(2026, 11, 1, 22));
  assert.ok(quota >= 2 && quota <= 3);
  for (let i = 0; i < quota; i++) db.prepare("INSERT INTO actions (type, ok, at) VALUES ('message', 1, ?)").run(iso(new Date(2026, 11, 1, 21, i)));
  assert.equal(canDo("message", cfg, new Date(2026, 11, 1, 23, 30)), false);
  assert.equal(canDo("message", cfg, new Date(2026, 11, 2, 0, 30)), false, "um 0:30 ist das Limit derselben Nacht noch voll");
  assert.equal(canDo("message", cfg, new Date(2026, 11, 2, 2, 59)), false);
  assert.equal(usage("message", new Date(2026, 11, 2, 1), cfg).today, quota);
  assert.equal(canDo("message", cfg, new Date(2026, 11, 2, 20, 0)), true, "die nächste Schicht hat wieder ein frisches Limit");
  db.exec("DELETE FROM actions");
  setAccountSetting("limits", {});
});

test("Nachtschicht: Einladungs-Rückzüge zählen im selben Limit-Tag", () => {
  db.exec("DELETE FROM actions");
  setAccountSetting("limits", { workingHours: { start: 20, end: 3, days: [0, 1, 2, 3, 4, 5, 6] } });
  db.prepare("INSERT INTO actions (type, ok, at) VALUES ('withdraw', 1, ?)").run(iso(new Date(2026, 11, 1, 22)));
  assert.equal(protection.withdrawnToday(new Date(2026, 11, 2, 1)), 1);
  assert.equal(protection.withdrawnToday(new Date(2026, 11, 2, 21)), 0);
  db.exec("DELETE FROM actions");
  setAccountSetting("limits", {});
});

test("Nachtschicht: Mails je Postfach zählen im selben Limit-Tag", () => {
  db.exec("DELETE FROM email_messages");
  setAccountSetting("limits", { workingHours: { start: 20, end: 3, days: [0, 1, 2, 3, 4, 5, 6] } });
  db.prepare("INSERT INTO email_messages (account, to_email, message_id, subject, root_subject, unsub_token, at) VALUES ('a@x.de', 'b@y.de', '<n1>', 's', 's', 't1', ?)").run(iso(new Date(2026, 11, 1, 22)));
  assert.equal(sentTodayBy("a@x.de", new Date(2026, 11, 2, 1)), 1, "nach Mitternacht noch dieselbe Nacht");
  assert.equal(sentTodayBy("a@x.de", new Date(2026, 11, 2, 21)), 0);
  db.exec("DELETE FROM email_messages");
  setAccountSetting("limits", {});
});

test("Nachtschicht: ungültige Werte werden zu brauchbaren Zeiten", () => {
  assert.deepEqual([night(9, 9, [1]).workingHours.start, night(9, 9, [1]).workingHours.end], [9, 10]);
  assert.equal(night(23, 23, [1]).workingHours.end, 24);
  assert.equal(night(0, 0, [1]).workingHours.end, 1, "0 bis 0 wird eine Stunde, nicht 24");
  assert.equal(night(20, 0, [1]).workingHours.end, 24, "0 Uhr als Ende heißt Mitternacht, keine Nachtschicht");
  assert.equal(isWorkingTime(night(20, 0, [1]), new Date(2026, 11, 1, 1, 0)), false);
  const c = night(22, 6, [5]);
  assert.deepEqual(sanitizeLimits(c), c, "Nachtschicht übersteht erneutes Bereinigen");
});

test("Nachtschicht: Zeitumstellung (Frühjahr, 2 Uhr gibt es nicht) – Schicht 20–3 hält das Limit", () => {
  setAccountSetting("limits", { workingHours: { start: 20, end: 3, days: [0, 1, 2, 3, 4, 5, 6] } });
  const cfg = limits.getLimits();
  // Samstag 28.3. 20 Uhr bis Sonntag 29.3. 3 Uhr (nur 6 Stunden): Limit-Tag wechselt nicht in der Nacht
  const a = limitDayStart(cfg, new Date(2026, 2, 28, 20, 5));
  const b = limitDayStart(cfg, new Date(2026, 2, 29, 1, 59));
  const c = limitDayStart(cfg, new Date(2026, 2, 29, 3, 30));
  assert.equal(a.getTime(), b.getTime());
  assert.ok(c.getTime() > b.getTime());
  setAccountSetting("limits", {});
});

test("Nachtschicht: Zeitumstellung (Herbst, 2 Uhr kommt doppelt) – Schicht 20–3 hat ein Limit für alle 7 Stunden", () => {
  setAccountSetting("limits", { workingHours: { start: 20, end: 3, days: [0, 1, 2, 3, 4, 5, 6] } });
  const cfg = limits.getLimits();
  const t0 = new Date(2026, 9, 24, 20, 0).getTime();
  const t1 = new Date(2026, 9, 25, 3, 0).getTime();
  assert.equal((t1 - t0) / 3600000, 8, "die Nacht hat 8 echte Stunden");
  const key = limitDayStart(cfg, new Date(t0)).getTime();
  for (let t = t0; t < t1; t += 15 * 60000) {
    assert.equal(isWorkingTime(cfg, new Date(t)), true);
    assert.equal(limitDayStart(cfg, new Date(t)).getTime(), key, new Date(t).toISOString());
  }
  setAccountSetting("limits", {});
});

// ---- Eigenschaftstest: zufällige Nachtschichten, 3 Wochen im Viertelstundentakt, mit Zeitumstellung ----
const WINDOWS = [new Date(2026, 9, 18, 0, 0), new Date(2026, 2, 22, 0, 0), new Date(2026, 5, 1, 0, 0)]; // Herbst, Frühjahr, Sommer
for (let seed = 1; seed <= 30; seed++) {
  test(`Nachtschicht: Limits werden nie überschritten, nichts außerhalb der Schicht [seed ${seed}]`, () => {
    const r = rng(seed * 104729);
    const int = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
    const start = int(17, 23), end = int(1, 8);
    const days = [...new Set(Array.from({ length: int(1, 7) }, () => int(0, 6)))];
    const daily = int(1, 8), weekly = daily + int(0, 12);
    setAccountSetting("limits", { workingHours: { start, end, days }, daily: { message: daily }, weekly: { message: weekly } });
    db.exec("DELETE FROM actions");
    const cfg = limits.getLimits();
    assert.ok(limits.isOvernight(cfg.workingHours));
    const t0 = WINDOWS[seed % 3].getTime();
    const done: number[] = [];
    let prevWorking = false, prevKey = 0;
    for (let t = t0; t < t0 + 21 * 24 * 3600_000; t += 15 * 60_000) {
      const now = new Date(t);
      const working = isWorkingTime(cfg, now);
      const key = limitDayStart(cfg, now).getTime();
      // eine zusammenhängende Schicht liegt immer in genau einem Limit-Tag
      if (working && prevWorking) assert.equal(key, prevKey, `Limit-Tag wechselt mitten in der Schicht (${now.toString()})`);
      prevWorking = working; prevKey = key;
      if (!working || !canDo("message", cfg, now)) continue;
      db.prepare("INSERT INTO actions (type, ok, at) VALUES ('message', 1, ?)").run(toSqlUtc(now));
      done.push(t);
    }
    assert.ok(done.length > 0, "es muss etwas gesendet werden dürfen");
    // 1) nie mehr als die Tagesquote je Limit-Tag
    const perDay = new Map<number, number>();
    for (const t of done) { const k = limitDayStart(cfg, new Date(t)).getTime(); perDay.set(k, (perDay.get(k) ?? 0) + 1); }
    for (const [k, n] of perDay) assert.ok(n <= dailyQuota(cfg, "message", new Date(k)), `${new Date(k).toString()}: ${n} > ${dailyQuota(cfg, "message", new Date(k))}`);
    // 2) nie mehr als das Wochenlimit in einem rollierenden 7-Tage-Fenster
    for (let i = 0; i < done.length; i++) {
      const inWeek = done.filter((t) => t <= done[i] && t > done[i] - 7 * 24 * 3600_000).length;
      assert.ok(inWeek <= weeklyQuota(cfg, "message", new Date(done[i])), `Woche: ${inWeek} > ${weeklyQuota(cfg, "message", new Date(done[i]))}`);
    }
    // 3) alles lag innerhalb der Arbeitszeit
    for (const t of done) assert.ok(isWorkingTime(cfg, new Date(t)));
    db.exec("DELETE FROM actions");
    setAccountSetting("limits", {});
  });
}

test("Nachtschicht: normale Arbeitszeiten verhalten sich unverändert", () => {
  const cfg = night(9, 18, [1, 2, 3, 4, 5]);
  assert.equal(limits.isOvernight(cfg.workingHours), false);
  for (const h of [0, 8, 9, 17, 18, 23]) {
    const now = new Date(2026, 11, 2, h, 30);
    assert.equal(limitDayStart(cfg, now).getTime(), new Date(2026, 11, 2).getTime());
    assert.equal(isWorkingTime(cfg, now), h >= 9 && h < 18);
  }
});

test("Nachtschicht: Tagesschlüssel für Abrufe und Import-Seiten ist die ganze Schicht", () => {
  const cfg = night(20, 3, [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(limitDayKey(cfg, new Date(2026, 11, 1, 21)), "2026-12-01");
  assert.equal(limitDayKey(cfg, new Date(2026, 11, 2, 1)), "2026-12-01", "nach Mitternacht noch derselbe Tag");
  assert.equal(limitDayKey(cfg, new Date(2026, 11, 2, 3)), "2026-12-02");
  assert.equal(limitDayKey(night(9, 18, [1]), new Date(2026, 11, 2, 1)), "2026-12-02");
});
