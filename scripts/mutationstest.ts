/**
 * Mutationstest für die Kernlogik: baut absichtlich kleine Fehler in den Code ein (z. B. „<“ statt „<=“ beim Limit)
 * und prüft, ob die Tiefentests (src/tiefentests.test.ts) anschlagen. Überlebt ein Fehler, fehlt ein Test.
 * Die Dateien werden nach jedem Versuch sofort wiederhergestellt.
 * Aufruf: npx tsx scripts/mutationstest.ts [Teil des Namens]   (dauert etwa 3–5 Minuten, sendet nichts)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

interface Mutant { name: string; file: string; from: string; to: string }
const M = (name: string, file: string, from: string, to: string): Mutant => ({ name, file, from, to });

const MUTANTS: Mutant[] = [
  // Limits
  M("Limits: Tagesquote darf das Limit überschreiten", "src/limits.ts", "const factor = 0.8 + 0.2 * dailyJitter(key, type);", "const factor = 0.8 + 0.4 * dailyJitter(key, type);"),
  M("Limits: Quote kann auf 0 abrunden", "src/limits.ts", "Math.max(1, Math.floor(max * factor))", "Math.floor(max * factor)"),
  M("Limits: Aufwärmphase halbiert nicht", "src/limits.ts", "if (cfg.warmupUntil && key <= cfg.warmupUntil) max = Math.floor(max / 2);", "if (cfg.warmupUntil && key <= cfg.warmupUntil) max = max;"),
  M("Limits: Aufwärmphase endet einen Tag zu früh", "src/limits.ts", "if (cfg.warmupUntil && key <= cfg.warmupUntil) max", "if (cfg.warmupUntil && key < cfg.warmupUntil) max"),
  M("Limits: Wochenlimit ignoriert", "src/limits.ts", "return u.today < dailyQuota(cfg, type, now) && u.week < weeklyQuota(cfg, type, now);", "return u.today < dailyQuota(cfg, type, now);"),
  M("Limits: Tageslimit um eins zu hoch", "src/limits.ts", "u.today < dailyQuota(cfg, type, now) &&", "u.today <= dailyQuota(cfg, type, now) &&"),
  M("Limits: Arbeitsende eingeschlossen", "src/limits.ts", "h >= start && h < end;", "h >= start && h <= end;"),
  M("Limits: Arbeitsbeginn ausgeschlossen", "src/limits.ts", "h >= start && h < end;", "h > start && h < end;"),
  M("Limits: Wochentage ignoriert", "src/limits.ts", "return days.includes(now.getDay()) && h >= start", "return h >= start"),
  M("Nachtschicht: Zeit nach Mitternacht zählt zum falschen Tag", "src/limits.ts", "days.includes((now.getDay() + 6) % 7) && h < end", "days.includes(now.getDay()) && h < end"),
  M("Nachtschicht: Ende nach Mitternacht eingeschlossen", "src/limits.ts", "days.includes((now.getDay() + 6) % 7) && h < end", "days.includes((now.getDay() + 6) % 7) && h <= end"),
  M("Nachtschicht: Limit-Tag wechselt um 0 Uhr", "src/limits.ts", "const hour = isOvernight(cfg.workingHours) ? cfg.workingHours.end : 0;", "const hour = 0;"),
  M("Nachtschicht: Limit-Tag nie vom Vortag", "src/limits.ts", "return today <= now ? today : at(-1);", "return today;"),
  M("Nachtschicht: Rückzüge zählen ab Mitternacht", "src/protection.ts", "const start = limitDayStart(getLimits(), now);", "const start = new Date(now); start.setHours(0, 0, 0, 0);"),
  M("Nachtschicht: Mails zählen ab Mitternacht", "src/email/store.ts", "const start = limitDayStart(getLimits(), now);", "const start = new Date(now); start.setHours(0, 0, 0, 0);"),
  M("Limits: Obergrenze pro Tag fehlt", "src/limits.ts", "const MAX_DAILY = 500;", "const MAX_DAILY = 5000000;"),
  M("Limits: Pause min/max vertauscht möglich", "src/limits.ts", "const max = Math.max(min, clampInt(dm.max", "const max = Math.min(min, clampInt(dm.max"),
  M("Limits: Zählung nicht je Konto", "src/limits.ts", "AND at >= ? AND account_id = ?\")\n    .get(type, sinceIso, currentAccountId())", "AND at >= ? AND 1 = ?\")\n    .get(type, sinceIso, 1)"),
  M("Limits: fehlgeschlagene Aktionen zählen", "src/limits.ts", "WHERE type = ? AND ok = 1 AND at >= ?", "WHERE type = ? AND at >= ?"),
  // Sperrlisten
  M("Sperrliste: Domain-Endung nicht an Punkt geprüft", "src/blocklist/store.ts", "dom === d || dom.endsWith(\".\" + d)", "dom === d || dom.endsWith(d)"),
  M("Sperrliste: Unterdomains nicht gesperrt", "src/blocklist/store.ts", "dom === d || dom.endsWith(\".\" + d)", "dom === d"),
  M("Sperrliste: Stichwort auch als Wortteil", "src/blocklist/store.ts", "(?![\\\\p{L}\\\\p{N}])`, \"u\")", "`, \"u\")"),
  M("Sperrliste: Abmeldungen ignoriert", "src/blocklist/store.ts", "if (email && unsub.has(email)) return \"Hat sich abgemeldet\";", ""),
  M("Sperrliste: Nicht kontaktieren ignoriert", "src/blocklist/store.ts", "if (c.do_not_contact) return \"Nicht kontaktieren\";", ""),
  M("Sperrliste: Firma nicht vereinheitlicht", "src/blocklist/store.ts", "const comp = c.company ? normCompany(c.company) : \"\";", "const comp = c.company ?? \"\";"),
  M("Sperrliste: Person nur mit Groß-/Kleinschreibung", "src/blocklist/store.ts", "const name = normName(`${c.first_name ?? \"\"} ${c.last_name ?? \"\"}`);", "const name = `${c.first_name ?? \"\"} ${c.last_name ?? \"\"}`;"),
  M("Sperrliste: Entsperren lässt Gestoppte nie anlaufen", "src/blocklist/store.ts", "if (!m(r)) { go.run", "if (false) { go.run"),
  M("Sperrliste: Stoppen trifft nur den ersten", "src/blocklist/store.ts", "for (const id of ids) stopped +=", "for (const id of ids.slice(0, 1)) stopped +="),
  // Team-Rechte
  M("Team: Pfad nicht kleingeschrieben", "src/team.ts", "p = decodeURIComponent(raw).toLowerCase();", "p = decodeURIComponent(raw);"),
  M("Team: kaputte Pfade erlaubt", "src/team.ts", "if (p === INVALID_PATH) return false;", ""),
  M("Team: Leser darf schreiben", "src/team.ts", "if (role === \"viewer\") return false;", ""),
  M("Team: Export für Mitarbeiter offen", "src/team.ts", "if (/^\\/api\\/contacts\\/[^/]+\\/export$/.test(p)) return false;", ""),
  M("Team: Schlüssel für Verwalter offen", "src/team.ts", "if (OWNER_ONLY.some((x) => under(p, x))) return false;", ""),
  M("Team: Unterpfade der Sperre nicht erfasst", "src/team.ts", "p === prefix || p.startsWith(prefix + \"/\")", "p === prefix"),
  M("Team: Zusammenführen für Mitarbeiter offen", "src/team.ts", "if (p === \"/api/contacts/merge-duplicates\") return false;", ""),
  M("Team: abgeschaltete Konten sichtbar", "src/team.ts", "return all.filter((a) => mine.has(a.id) && a.active);", "return all.filter((a) => mine.has(a.id));"),
  M("Team: alle Konten sichtbar", "src/team.ts", "return all.filter((a) => mine.has(a.id) && a.active);", "return all;"),
  // Zeitversetzt senden
  M("Zeitversetzt: sendet vor der Zeit", "src/inbox/scheduled.ts", "status = 'pending' AND send_at <= ? AND", "status = 'pending' AND send_at <= datetime('now', '+3 years') AND"),
  M("Zeitversetzt: Sperrliste beim Senden ignoriert", "src/inbox/scheduled.ts", "if (blocked) {", "if (false) {"),
  M("Zeitversetzt: Planer-Pause ignoriert", "src/inbox/scheduled.ts", "if (p.paused) return", "if (false) return"),
  M("Zeitversetzt: Arbeitszeit ignoriert", "src/inbox/scheduled.ts", "if (!isWorkingTime(cfg, now)) return", "if (false) return"),
  M("Zeitversetzt: Abgebrochenes sendet trotzdem", "src/inbox/scheduled.ts", "WHERE id = ? AND status IN ('pending', 'failed')\").run(id);\n  if (!r.changes) throw new Error(\"Die Nachricht wird gerade gesendet oder ist schon weg\");", "WHERE id = ? AND 0\").run(id);\n  if (false) throw new Error(\"Die Nachricht wird gerade gesendet oder ist schon weg\");"),
  M("Zeitversetzt: Grenze 50 fehlt", "src/inbox/scheduled.ts", "if (n >= MAX_PENDING)", "if (false)"),
  M("Zeitversetzt: Vergangenheit erlaubt", "src/inbox/scheduled.ts", "d.getTime() < now.getTime() - 60_000", "false"),
  M("Zeitversetzt: kein Schutz vor Doppelversand", "src/inbox/scheduled.ts", "if (!claim.changes) return;", ""),
  M("Zeitversetzt: Mail wird nach Fehler immer wiederholt", "src/inbox/scheduled.ts", "const retry = attempts < MAX_ATTEMPTS && (e instanceof NotSentError || (conv.channel === \"email\" && TRANSIENT.has(code)));", "const retry = attempts < MAX_ATTEMPTS;"),
  // Planer
  M("Planer: Pause ignoriert", "src/engine.ts", "if (isPaused().paused) return false;", ""),
  M("Planer: Arbeitszeit ignoriert", "src/engine.ts", "if (!isWorkingTime(getLimits())) return false;", ""),
  M("Planer: Tageslimit ignoriert", "src/engine.ts", "if (t && !can(t)) continue;", ""),
  M("Planer: Sperrliste ignoriert", "src/engine.ts", "if (blocked) return { kind: \"skip\", detail: `Gesperrt: ${blocked}` };", ""),
  M("Planer: schon angeschrieben wird nochmal angeschrieben", "src/engine.ts", "if (step.type === \"message\" && c.messaged_at && !again) return { kind: \"skip\", detail: \"Schon angeschrieben\" };", ""),
  M("Planer: Einladung doppelt möglich", "src/engine.ts", "if (step.type === \"invite\" && (c.connection === \"connected\" || c.connection === \"pending\")) {", "if (false) {"),
  M("Planer: Antwort stoppt nicht alle Kampagnen", "src/engine.ts", "WHERE contact_id = ? AND state = 'active'\")\n    .run(detail, contactId);", "WHERE contact_id = ? AND state = 'active' AND 0\")\n    .run(detail, contactId);"),
  M("Planer: Konto-Filter fehlt", "src/engine.ts", "AND k.account_id = ? AND", "AND ? > 0 AND"),
  M("Planer: Fehlversuche ohne Ende", "src/engine.ts", "if (attempts >= 3) setState(e, \"failed\", r.detail);", "if (false) setState(e, \"failed\", r.detail);"),
  M("Planer: andere Kampagne wird nicht beachtet", "src/engine.ts", "AND campaign_id IS NOT NULL AND campaign_id != ?", "AND campaign_id IS NOT NULL AND campaign_id = ?"),
];

const only = process.argv[2]?.toLowerCase();
const list = only ? MUTANTS.filter((m) => m.name.toLowerCase().includes(only)) : MUTANTS;
const results: { name: string; status: "erkannt" | "ÜBERLEBT" | "nicht anwendbar"; by?: string }[] = [];

// Bei Abbruch (Strg+C, Beenden) immer die Originaldatei zurückschreiben
let restore: (() => void) | null = null;
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { restore?.(); process.exit(130); });

for (const m of list) {
  const src = readFileSync(m.file, "utf8");
  const n = src.split(m.from).length - 1;
  if (n !== 1) { results.push({ name: m.name, status: "nicht anwendbar", by: `Fundstellen: ${n}` }); console.log(`? ${m.name} (Fundstellen: ${n})`); continue; }
  restore = () => writeFileSync(m.file, src);
  writeFileSync(m.file, src.replace(m.from, () => m.to));
  try {
    const r = spawnSync("npx", ["tsx", "--import", "./src/test-setup.ts", "--test", "src/tiefentests.test.ts", "src/nachtschicht.test.ts"], { encoding: "utf8", timeout: 170_000, maxBuffer: 50_000_000 });
    if (r.error || r.signal) { results.push({ name: m.name, status: "nicht anwendbar", by: "Zeitüberschreitung" }); console.log(`? ${m.name} (Zeitüberschreitung)`); continue; }
    const failed = (r.stdout.match(/^not ok \d+ - (.*)$/gm) ?? []).map((l) => l.replace(/^not ok \d+ - /, ""));
    const typeErr = /SyntaxError|TransformError/.test(r.stderr + r.stdout);
    if (typeErr) { results.push({ name: m.name, status: "nicht anwendbar", by: "Syntaxfehler" }); console.log(`? ${m.name} (Syntaxfehler)`); continue; }
    if (r.status !== 0 || failed.length) { results.push({ name: m.name, status: "erkannt", by: failed[0] ?? "Abbruch/Zeitüberschreitung" }); console.log(`✓ ${m.name}  ← ${failed[0] ?? "Abbruch"}`); }
    else { results.push({ name: m.name, status: "ÜBERLEBT" }); console.log(`✗ ÜBERLEBT: ${m.name}`); }
  } finally {
    restore();
    restore = null;
  }
}
const killed = results.filter((r) => r.status === "erkannt").length;
const valid = results.filter((r) => r.status !== "nicht anwendbar").length;
console.log(`\nErkannt: ${killed} von ${valid} eingebauten Fehlern (${valid ? Math.round((killed / valid) * 100) : 0} %)`);
for (const r of results.filter((r) => r.status !== "erkannt")) console.log(`  ${r.status}: ${r.name}${r.by ? " – " + r.by : ""}`);
process.exit(results.some((r) => r.status !== "erkannt") ? 1 : 0);
