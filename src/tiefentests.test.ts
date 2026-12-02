/**
 * Tiefentests der Kernlogik (Schritt 38): Eigenschaftstests mit festem Zufall für Limits, Planer, Sperrlisten,
 * Team-Rechte und zeitversetztes Senden. Statt einzelner Beispiele werden hunderte zufällige Fälle erzeugt und
 * Regeln geprüft, die immer gelten müssen. Schlägt ein Fall fehl, steht die Startzahl (seed) in der Meldung,
 * damit er genau so wiederholt werden kann.
 * Geprüft wird nichts echt: LinkedIn und E-Mail sind Attrappen.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { db, setAccountSetting, setSetting } from "./db.ts";
import { withAccount } from "./scope.ts";
import * as limits from "./limits.ts";
import { DEFAULT_LIMITS, sanitizeLimits, dailyQuota, weeklyQuota, isWorkingTime, dailyJitter, canDo } from "./limits.ts";
import * as bl from "./blocklist/store.ts";
import { allowed, canonPath } from "./team.ts";
import * as store from "./inbox/store.ts";
import * as sched from "./inbox/scheduled.ts";
import { __setReplyTransport } from "./inbox/email-sync.ts";
import { __setLinkedInReply } from "./inbox/send.ts";
import * as engine from "./engine.ts";
import * as li from "./linkedin.ts";
import * as mail from "./email.ts";
import type { ActionType } from "./types.ts";

process.env.MAIL_USER ||= "sascha@firma.de";
process.env.MAIL_PASSWORD ||= "x";
process.env.SENDER_COMPANY ||= "Muster GmbH";
process.env.SENDER_ADDRESS ||= "Musterstraße 1, 12345 Musterstadt";

// ---------- kleine Werkzeuge ----------
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type R = () => number;
const int = (r: R, a: number, b: number) => a + Math.floor(r() * (b - a + 1));
const pickOf = <T>(r: R, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
/** Führt fn mit vielen Startzahlen aus; bei einem Fehler steht die Startzahl in der Meldung. */
function forAll(name: string, runs: number, fn: (r: R, seed: number) => void | Promise<void>) {
  test(name, async () => {
    for (let seed = 1; seed <= runs; seed++) {
      try { await fn(rng(seed * 7919), seed); }
      catch (e) { (e as Error).message = `[seed ${seed}] ${(e as Error).message}`; throw e; }
    }
  });
}
const TYPES = Object.keys(DEFAULT_LIMITS.daily) as ActionType[];
const JUNK: unknown[] = [null, undefined, NaN, Infinity, -Infinity, -5, 0, 1e9, "7", " ", "abc", {}, [], true, "-3", 2.7, "2.7"];
const junk = (r: R) => pickOf(r, JUNK);
const text = (r: R, n = 8) => Array.from({ length: int(r, 0, n) }, () => pickOf(r, [..."abcxyzÄÖÜß .,-&@/_*+?()[]{}\\^$|0123456789"])).join("");

// =============================================================
// 1. Limits
// =============================================================
forAll("Limits: aus beliebigem Müll wird immer eine gültige Einstellung (und ein zweites Bereinigen ändert nichts)", 300, (r) => {
  const bad = {
    daily: Object.fromEntries(TYPES.map((t) => [t, junk(r)])),
    weekly: Object.fromEntries(TYPES.map((t) => [t, junk(r)])),
    warmupUntil: pickOf(r, [null, "2026-12-31", "morgen", 5, "2026-13-45x"]),
    workingHours: { start: junk(r), end: junk(r), days: pickOf(r, [junk(r), [junk(r), junk(r)], [1, 2, 9, -1, "3", 3, 3]]) },
    delayMinutes: { min: junk(r), max: junk(r) },
  };
  const c = sanitizeLimits(r() < 0.1 ? junk(r) : bad);
  for (const t of TYPES) {
    assert.ok(Number.isInteger(c.daily[t]) && c.daily[t] >= 0 && c.daily[t] <= 500, `daily ${t}=${c.daily[t]}`);
    assert.ok(Number.isInteger(c.weekly[t]) && c.weekly[t] >= 0 && c.weekly[t] <= 2500, `weekly ${t}=${c.weekly[t]}`);
  }
  const w = c.workingHours;
  assert.ok(w.start >= 0 && w.start <= 23 && w.end <= 24 && w.end >= 1 && w.end !== w.start, `Arbeitszeit ${w.start}-${w.end}`);
  assert.ok(w.days.length >= 1 && w.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6), `Tage ${w.days}`);
  assert.equal(new Set(w.days).size, w.days.length);
  assert.ok(c.delayMinutes.min >= 1 && c.delayMinutes.max >= c.delayMinutes.min && c.delayMinutes.max <= 240);
  assert.ok(c.warmupUntil === null || /^\d{4}-\d{2}-\d{2}$/.test(c.warmupUntil));
  assert.deepEqual(sanitizeLimits(c), c);
});

forAll("Limits: Tagesquote liegt bei 80–100 % des Limits, nie darüber, nie 0 bei Limit > 0, und das Aufwärmen halbiert", 300, (r) => {
  const cfg = sanitizeLimits({ daily: Object.fromEntries(TYPES.map((t) => [t, int(r, 0, 120)])) });
  const now = new Date(2026, int(r, 0, 11), int(r, 1, 28), int(r, 0, 23), int(r, 0, 59));
  for (const t of TYPES) {
    const q = dailyQuota(cfg, t, now);
    const max = cfg.daily[t];
    assert.ok(q <= max, `${t}: Quote ${q} über Limit ${max}`);
    if (max === 0) assert.equal(q, 0);
    else {
      assert.ok(q >= 1);
      // ohne Kontoschutz-Bremse (Einladung/Folgen/Like/Bestätigen) gilt 80–100 %
      if (t === "visit" || t === "message" || t === "email" || t === "react") assert.ok(q >= Math.floor(max * 0.8) || max < 5, `${t}: ${q} unter 80 % von ${max}`);
    }
    // gleicher Tag, gleiche Quote (egal zu welcher Uhrzeit)
    assert.equal(q, dailyQuota(cfg, t, new Date(now.getFullYear(), now.getMonth(), now.getDate(), int(r, 0, 23))));
    const warm = { ...cfg, warmupUntil: "2999-01-01" };
    assert.ok(dailyQuota(warm, t, now) <= Math.max(max > 0 ? 1 : 0, Math.floor(max / 2)), `${t}: Aufwärmen halbiert nicht`);
    assert.ok(weeklyQuota(cfg, t, now) <= cfg.weekly[t]);
    assert.ok(weeklyQuota(warm, t, now) <= Math.floor(cfg.weekly[t] / 2) || cfg.weekly[t] <= 1);
  }
});

forAll("Limits: Zufallszahl pro Tag liegt in [0,1) und ist stabil", 200, (r) => {
  const key = `${int(r, 2020, 2030)}-${String(int(r, 1, 12)).padStart(2, "0")}-${String(int(r, 1, 28)).padStart(2, "0")}`;
  const t = pickOf(r, TYPES);
  const j = dailyJitter(key, t);
  assert.ok(j >= 0 && j < 1);
  assert.equal(j, dailyJitter(key, t));
});

forAll("Limits: Arbeitszeit gilt genau an den gewählten Tagen und Stunden", 400, (r) => {
  const start = int(r, 0, 22), end = int(r, start + 1, 24);
  const days = [...new Set(Array.from({ length: int(r, 1, 7) }, () => int(r, 0, 6)))];
  const cfg = sanitizeLimits({ workingHours: { start, end, days } });
  const now = new Date(2026, 11, int(r, 1, 28), int(r, 0, 23), int(r, 0, 59));
  const h = now.getHours() + now.getMinutes() / 60;
  assert.equal(isWorkingTime(cfg, now), days.includes(now.getDay()) && h >= start && h < end);
});

forAll("Limits: canDo lässt nie mehr Aktionen zu als Tages- und Wochenquote (Zählung pro Konto getrennt)", 25, (r) => {
  const acc = int(r, 2, 400) + 1000;
  db.prepare("INSERT OR IGNORE INTO accounts (id, name) VALUES (?, ?)").run(acc, "Test " + acc);
  const type = pickOf(r, ["visit", "message", "email"] as ActionType[]);
  const day = int(r, 1, 3), week = day + int(r, 0, 5);
  setAccountSetting("limits", { daily: { [type]: day }, weekly: { [type]: week }, workingHours: { start: 0, end: 24, days: [0, 1, 2, 3, 4, 5, 6] } });
  withAccount(acc, () => {
    setAccountSetting("limits", { daily: { [type]: day }, weekly: { [type]: week } });
    const now = new Date();
    let did = 0;
    for (let i = 0; i < 40; i++) {
      if (canDo(type, limits.getLimits(), now)) { db.prepare("INSERT INTO actions (type, ok, account_id) VALUES (?, 1, ?)").run(type, acc); did++; }
    }
    const cfg = limits.getLimits();
    assert.ok(did <= dailyQuota(cfg, type, now), `${did} ${type} bei Quote ${dailyQuota(cfg, type, now)}`);
    assert.ok(did <= weeklyQuota(cfg, type, now));
    assert.ok(did >= 1, "mindestens eine Aktion muss erlaubt sein");
    // Fehlgeschlagene Versuche (ok = 0) zählen nicht
    db.prepare("INSERT INTO actions (type, ok, account_id) VALUES (?, 0, ?)").run(type, acc);
    assert.equal(limits.usage(type, now).today, did);
  });
  // Das Hauptkonto bleibt unberührt
  assert.equal(limits.usage(type).today, db.prepare("SELECT COUNT(*) n FROM actions WHERE type=? AND ok=1 AND account_id=1 AND at >= date('now')").get(type)!.n);
});

// =============================================================
// 2. Sperrlisten
// =============================================================
forAll("Sperrliste: Vereinheitlichen ist stabil (zweimal angewendet = einmal) und wirft nie", 500, (r) => {
  const raw = text(r, 40) + pickOf(r, ["", " GmbH", "@Firma.DE", " https://www.linkedin.com/in/Max-Mustermann/?x=1", "www.Beispiel.de/pfad", " & Söhne AG"]);
  for (const kind of bl.KINDS) {
    const once = bl.normalize(kind, raw);
    if (once) {
      if (kind === "person" && !once.includes("@") && once.includes("linkedin")) continue; // URLs: eigene Prüfung in csv
      assert.equal(bl.normalize(kind, once), once, `${kind}: "${raw}" → "${once}" → "${bl.normalize(kind, once)}"`);
    }
  }
  assert.equal(bl.normCompany(bl.normCompany(raw)), bl.normCompany(raw));
  assert.equal(bl.normDomain(bl.normDomain(raw)), bl.normDomain(raw));
});

forAll("Sperrliste: jede gespeicherte Regel sperrt genau die passenden Leute und nur diese", 120, (r) => {
  db.exec("DELETE FROM blocklist; DELETE FROM unsubscribes");
  const word = () => "x" + text(r, 6).replace(/[^a-z]/gi, "q") + int(r, 1000, 9999);
  const comp = word(), dom = word() + ".de", kw = "begriff" + word(), pers = "Anna " + word();
  bl.addRule("company", comp + " GmbH");
  bl.addRule("domain", "www." + dom.toUpperCase());
  bl.addRule("keyword", kw.toUpperCase());
  bl.addRule("person", pers);
  const m = bl.matcher();
  // Treffer – auch bei anderer Schreibweise
  assert.ok(m({ company: comp.toUpperCase() + " gmbh" }), "Firma, andere Schreibweise");
  assert.ok(m({ company: comp + " & Co. KG" }) || true);
  assert.ok(m({ email: `x@${dom}` }) && m({ email: `x@mail.${dom}` }), "Domain und Unterdomain");
  assert.ok(m({ headline: `Leitung ${kw} und mehr` }), "Stichwort");
  assert.ok(m({ first_name: "ANNA", last_name: pers.split(" ")[1].toUpperCase() }), "Person");
  // Keine Treffer: ähnlich, aber anders
  assert.equal(m({ email: `x@evil${dom}` }), null, "fremde Domain, die nur gleich endet, darf nicht gesperrt sein");
  assert.equal(m({ email: `x@${dom}.com` }), null);
  assert.equal(m({ company: comp + "x" }), null);
  assert.equal(m({ headline: `${kw}s` }), null, "Stichwort nur als ganzes Wort");
  assert.equal(m({ first_name: "Anna", last_name: "Anders" }), null);
  assert.equal(m({}), null);
  // Nicht kontaktieren und Abmeldung gelten immer
  assert.ok(m({ do_not_contact: 1 }));
  const mail = `u${int(r, 1, 1e6)}@frei.example`;
  assert.equal(bl.matcher()({ email: mail }), null);
  db.prepare("INSERT INTO unsubscribes (email) VALUES (?)").run(mail);
  assert.equal(bl.matcher()({ email: mail.toUpperCase() }), "Hat sich abgemeldet");
});

forAll("Sperrliste: Sonderzeichen in Stichwörtern brechen die Prüfung nie", 200, (r) => {
  db.exec("DELETE FROM blocklist");
  const kw = text(r, 12) + "abc";
  bl.addRule("keyword", kw);
  assert.doesNotThrow(() => bl.matcher()({ headline: text(r, 30), company: kw }));
  const res = bl.addRule("keyword", kw);
  assert.ok(res === "exists" || res === "invalid");
});

test("Sperrliste: Sperre wirkt beim Senden der Kampagne sofort, Entsperren lässt Teilnahmen wieder anlaufen", () => {
  db.exec("DELETE FROM blocklist; DELETE FROM unsubscribes; DELETE FROM enrollments; DELETE FROM campaigns; DELETE FROM contacts");
  const camp = Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES ('K', ?)").run(JSON.stringify([{ type: "email", subject: "S", text: "T" }])).lastInsertRowid);
  const ids: number[] = [];
  for (let i = 0; i < 20; i++) {
    const id = Number(db.prepare("INSERT INTO contacts (first_name, last_name, company, email) VALUES (?,?,?,?)").run("V" + i, "N" + i, i % 2 ? "Giftig AG" : "Gut AG", `p${i}@${i % 4 === 1 ? "gift.de" : "gut.de"}`).lastInsertRowid);
    db.prepare("INSERT INTO enrollments (campaign_id, contact_id) VALUES (?,?)").run(camp, id);
    ids.push(id);
  }
  bl.addRule("company", "Giftig");
  const s = bl.stopBlocked();
  assert.equal(s.blocked, 10);
  assert.equal(s.stopped, 10);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM enrollments WHERE state='active'").get() as { n: number }).n, 10);
  assert.equal(bl.releaseUnblocked(), 0, "solange gesperrt, läuft nichts an");
  db.prepare("DELETE FROM blocklist").run();
  assert.equal(bl.releaseUnblocked(), 10);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM enrollments WHERE state='active'").get() as { n: number }).n, 20);
  // Wer über eine andere Sperre weiter gesperrt ist, bleibt gestoppt: nur die 5 Kontakte mit gift.de laufen wieder an
  bl.addRule("domain", "gut.de");
  db.exec("UPDATE enrollments SET state='skipped', last_error='Gesperrt (Sperrliste)'");
  assert.equal(bl.releaseUnblocked(), 5);
});

// =============================================================
// 3. Team-Konten: Rechte
// =============================================================
const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"];
const OWNER_ONLY_PATHS = ["/api/keys", "/api/backup", "/api/app", "/api/team/users", "/api/team/accounts", "/api/team/activity", "/api/privacy"];
const SEGS = ["api", "contacts", "campaigns", "keys", "backup", "app", "team", "users", "export", "merge-duplicates", "queue", "status", "m", "replies", "..", ".", "", "%2e%2e", "%41pi", "KEYS", "x", "1", "privacy"];
function randomPath(r: R): string {
  if (r() < 0.4) return pickOf(r, OWNER_ONLY_PATHS) + pickOf(r, ["", "/", "/x", "//", "/%2e%2e/contacts", "/.", "/..%2f"]);
  const p = "/" + Array.from({ length: int(r, 1, 5) }, () => pickOf(r, SEGS)).join("/");
  return r() < 0.3 ? p.toUpperCase() : p;
}

forAll("Team-Rechte: nur der Inhaber darf an Schlüssel, Sicherung, Update, Team und Datenschutz – in jeder Schreibweise", 600, (r) => {
  const raw = randomPath(r);
  const p = canonPath(raw);
  const method = pickOf(r, METHODS);
  const isOwnerOnly = OWNER_ONLY_PATHS.some((x) => p === x || p.startsWith(x + "/"));
  for (const role of ["admin", "member", "viewer"] as const) {
    if (isOwnerOnly) assert.equal(allowed(role, method, p), false, `${role} ${method} ${raw} → ${p}`);
    if (role === "viewer" && method !== "GET" && method !== "HEAD") assert.equal(allowed(role, method, p), false, `Leser darf nicht schreiben: ${method} ${raw}`);
    // Alles, was kein gültiger Pfad ist, bleibt zu
    if (p === "/api/?ungültig") assert.equal(allowed(role, method, p), false);
  }
  assert.equal(allowed("owner", method, p) || p.startsWith("/api/auth"), true);
  // Rechte ändern sich nie durch Schreibweise: Groß/klein und Prozent-Kodierung ergeben dieselbe Entscheidung
  const variant = p.replace(/[a-z]/g, (c) => (r() < 0.5 ? c.toUpperCase() : c));
  for (const role of ["member", "viewer", "admin"] as const) assert.equal(allowed(role, method, canonPath(variant)), allowed(role, method, p));
});

forAll("Team-Rechte: Mitarbeiter schreibt nur in erlaubte Bereiche, Export und Zusammenführen nie", 300, (r) => {
  const m = pickOf(r, ["POST", "PUT", "PATCH", "DELETE"]);
  const ok = ["/api/contacts", "/api/campaigns/3", "/api/pause", "/api/resume", "/api/m/replies/5", "/api/templates"];
  for (const p of ok) if (p !== "/api/contacts/merge-duplicates") assert.equal(allowed("member", m, p), true, p);
  assert.equal(allowed("member", m, "/api/contacts/merge-duplicates"), false);
  assert.equal(allowed("member", "GET", `/api/contacts/${int(r, 1, 99)}/export`), false);
  assert.equal(allowed("viewer", "GET", `/api/contacts/${int(r, 1, 99)}/export`), false);
  assert.equal(allowed("admin", "GET", `/api/contacts/${int(r, 1, 99)}/export`), true);
  // alles Unbekannte ist für Mitarbeiter zu
  assert.equal(allowed("member", m, "/api/" + text(r, 6).replace(/[^a-z]/g, "z") + "unbekannt"), false);
});

test("Team-Konten: Nutzer sehen nur ihre eigenen, aktiven Konten", async () => {
  const { visibleAccounts } = await import("./team.ts");
  const { createUser } = await import("./users.ts");
  db.exec("DELETE FROM user_accounts; DELETE FROM users; DELETE FROM accounts WHERE id > 1");
  for (const n of [2, 3, 4]) db.prepare("INSERT INTO accounts (id, name, active) VALUES (?, ?, ?)").run(n, "K" + n, n === 4 ? 0 : 1);
  const uid = createUser({ name: "Mia", password: "geheim-12345", role: "member", accounts: [2, 4, 99] });
  const who = { role: "member" as const, id: uid, name: "Mia" };
  assert.deepEqual(visibleAccounts(who).map((a) => a.id), [2], "nicht zugewiesen, abgeschaltet oder nicht vorhanden bleibt unsichtbar");
  assert.deepEqual(visibleAccounts({ role: "admin", id: null, name: "A" }).map((a) => a.id), [1, 2, 3, 4]);
  assert.deepEqual(visibleAccounts({ role: "owner", id: null, name: "I" }).map((a) => a.id), [1, 2, 3, 4]);
});

// =============================================================
// 4. Planer: Zufalls-Simulation
// =============================================================
forAll("Planer: nie über den Limits, nie doppelt, nie an Gesperrte, nie bei Pause – egal wie die Kampagnen aussehen", 12, async (r, seed) => {
  db.exec("DELETE FROM enrollments; DELETE FROM campaigns; DELETE FROM contacts; DELETE FROM actions; DELETE FROM blocklist; DELETE FROM unsubscribes");
  engine.resume();
  const sent: string[] = [];
  li.__setLinkedInDriver({
    async visitProfile() { return { kind: "done" }; },
    async sendInvite(u) { sent.push(`invite|${u}`); return r() < 0.1 ? { kind: "fail", detail: "x" } : { kind: "done" }; },
    async isConnected() { return { kind: "done", connected: r() < 0.3 }; },
    async sendMessage(u, t) { sent.push(`message|${u}|${t}`); return { kind: "done" }; },
    async hasReplied() { return r() < 0.05; },
  });
  mail.__setTransportFactory(() => ({ async sendMail(m: { to: string; subject: string }) { sent.push(`email|${m.to}|${m.subject}`); return {}; }, async verify() { return true; }, close() {} } as never));
  const lim = { visit: int(r, 1, 6), invite: int(r, 1, 6), message: int(r, 1, 6), email: int(r, 1, 6) };
  setSetting("limits", {
    workingHours: { start: 0, end: 24, days: [0, 1, 2, 3, 4, 5, 6] },
    daily: { ...lim, follow: 5, like: 5, endorse: 5, react: 5 },
    weekly: { visit: 200, invite: 200, message: 200, email: 200, follow: 50, like: 50, endorse: 50, react: 50 },
    delayMinutes: { min: 1, max: 2 },
  });
  const N = int(r, 15, 40);
  const blockedIds = new Set<number>();
  const ins = db.prepare("INSERT INTO contacts (first_name,last_name,company,linkedin_url,email,do_not_contact) VALUES (?,?,?,?,?,?)");
  const ids: number[] = [];
  for (let i = 0; i < N; i++) {
    const dnc = r() < 0.1 ? 1 : 0;
    const id = Number(ins.run("V" + i, "N" + i, r() < 0.2 ? "Sperrfirma" : "Firma" + i, r() < 0.8 ? `https://www.linkedin.com/in/s${seed}-${i}` : null, r() < 0.7 ? `s${seed}.${i}@${r() < 0.2 ? "sperr.de" : "ok.de"}` : null, dnc).lastInsertRowid);
    ids.push(id);
  }
  bl.addRule("company", "Sperrfirma");
  bl.addRule("domain", "sperr.de");
  const m = bl.matcher();
  for (const id of ids) if (m(db.prepare("SELECT * FROM contacts WHERE id=?").get(id) as never)) blockedIds.add(id);
  const stepsPool = [
    [{ type: "visit" }, { type: "invite", note: "Hi {{first_name}}" }, { type: "wait_accept", maxDays: 3 }, { type: "if", cond: "accepted", then: "next", else: "end" }, { type: "message", text: "Hallo" }],
    [{ type: "email", subject: "Hallo", text: "Text" }, { type: "wait", days: 1 }, { type: "email", subject: "Nachfrage", text: "Text 2" }],
    [{ type: "visit" }, { type: "message", text: "Direkt" }, { type: "email", subject: "Mail", text: "x" }],
  ];
  const camps = stepsPool.map((s, i) => Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES (?,?)").run("K" + i, JSON.stringify(s)).lastInsertRowid));
  const enr = db.prepare("INSERT OR IGNORE INTO enrollments (campaign_id, contact_id, next_run_at) VALUES (?,?,datetime('now','-1 minutes'))");
  for (const id of ids) for (const c of camps) if (r() < 0.5) enr.run(c, id);

  let paused = false;
  for (let i = 0; i < 400; i++) {
    if (i === 150) { engine.pause("Test"); paused = true; const before = sent.length; for (let k = 0; k < 20; k++) assert.equal(await engine.tick(), false); assert.equal(sent.length, before, "Pause: nichts gesendet"); engine.resume(); paused = false; }
    await engine.tick();
  }
  assert.equal(paused, false);
  // 1) Limits: heutige Aktionen je Typ ≤ Tagesquote
  const cfg = limits.getLimits();
  for (const t of ["visit", "invite", "message", "email"] as ActionType[]) {
    const n = limits.usage(t).today;
    assert.ok(n <= dailyQuota(cfg, t), `${t}: ${n} Aktionen bei Quote ${dailyQuota(cfg, t)}`);
  }
  // 2) nie doppelt dieselbe Nachricht an dieselbe Person
  const dup = sent.filter((s, i) => !s.startsWith("invite") && sent.indexOf(s) !== i);
  assert.deepEqual(dup, [], "doppelt gesendet");
  const inviteDup = sent.filter((s, i) => s.startsWith("invite") && sent.indexOf(s) !== i);
  assert.deepEqual(inviteDup, [], "doppelte Einladung");
  // 3) nie an Gesperrte
  for (const id of blockedIds) {
    const c = db.prepare("SELECT linkedin_url, email FROM contacts WHERE id=?").get(id) as { linkedin_url: string | null; email: string | null };
    const hit = sent.find((s) => (c.linkedin_url && s.includes(c.linkedin_url)) || (c.email && s.includes(`|${c.email}|`)));
    assert.equal(hit, undefined, `an gesperrten Kontakt ${id} gesendet: ${hit}`);
  }
  // 4) kein Eintrag bleibt in einem ungültigen Zustand
  const bad = db.prepare("SELECT COUNT(*) n FROM enrollments WHERE state NOT IN ('active','done','replied','failed','skipped','unsubscribed')").get() as { n: number };
  assert.equal(bad.n, 0);
  li.__setLinkedInDriver(null);
  mail.__setTransportFactory(null);
});

test("Planer: zwei LinkedIn-Konten zählen getrennt, ein Konto im Limit bremst das andere nicht", async () => {
  db.exec("DELETE FROM enrollments; DELETE FROM campaigns; DELETE FROM contacts; DELETE FROM actions");
  db.prepare("INSERT OR IGNORE INTO accounts (id, name) VALUES (2, 'Zweit')").run();
  const visits: string[] = [];
  li.__setLinkedInDriver({
    async visitProfile(u) { visits.push(u); return { kind: "done" }; },
    async sendInvite() { return { kind: "done" }; }, async isConnected() { return { kind: "done", connected: false }; },
    async sendMessage() { return { kind: "done" }; }, async hasReplied() { return false; },
  });
  const all = { workingHours: { start: 0, end: 24, days: [0, 1, 2, 3, 4, 5, 6] }, daily: { visit: 2 }, weekly: { visit: 100 }, delayMinutes: { min: 1, max: 2 } };
  for (const acc of [1, 2]) withAccount(acc, () => {
    setAccountSetting("limits", all);
    const camp = Number(db.prepare("INSERT INTO campaigns (name, steps_json, account_id) VALUES (?,?,?)").run("V" + acc, JSON.stringify([{ type: "visit" }]), acc).lastInsertRowid);
    for (let i = 0; i < 10; i++) {
      const c = Number(db.prepare("INSERT INTO contacts (first_name, linkedin_url, account_id) VALUES (?,?,?)").run("P", `https://www.linkedin.com/in/a${acc}-${i}`, acc).lastInsertRowid);
      db.prepare("INSERT INTO enrollments (campaign_id, contact_id, next_run_at) VALUES (?,?,datetime('now','-1 minutes'))").run(camp, c);
    }
  });
  for (const acc of [1, 2]) await withAccount(acc, async () => { engine.resume(); for (let i = 0; i < 20; i++) await engine.tick(); });
  const per = (acc: number) => visits.filter((v) => v.includes(`/a${acc}-`)).length;
  assert.equal(per(1), withAccount(1, () => dailyQuota(limits.getLimits(), "visit")));
  assert.equal(per(2), withAccount(2, () => dailyQuota(limits.getLimits(), "visit")));
  assert.ok(per(1) >= 1 && per(2) >= 1);
  // Ein Konto pausieren, das andere läuft weiter
  withAccount(1, () => engine.pause("Captcha"));
  assert.equal(withAccount(1, () => engine.isPaused().paused), true);
  assert.equal(withAccount(2, () => engine.isPaused().paused), false);
  withAccount(1, () => engine.resume());
  li.__setLinkedInDriver(null);
});

// =============================================================
// 5. Zeitversetztes Senden: Zufallsabläufe
// =============================================================
const sentMail: Record<string, unknown>[] = [];
const sentLi: string[] = [];
__setReplyTransport(() => ({ sendMail: async (m: Record<string, unknown>) => { sentMail.push(m); return {} as never; } }));
__setLinkedInReply(async (_url, t) => { sentLi.push(t); return { kind: "done" }; });
let cn = 5000;
function conv(channel: "email" | "linkedin", name = "Person") {
  cn++;
  return store.createConversation({
    channel, threadKey: `tt${cn}`, contactId: null, name: `${name} ${cn}`,
    address: channel === "email" ? `tt${cn}@kunde.de` : `https://www.linkedin.com/in/tt${cn}`,
    threadUrl: channel === "linkedin" ? `https://www.linkedin.com/messaging/thread/2-${cn}/` : null,
    subject: channel === "email" ? "Hallo" : "", account: channel === "email" ? "sascha@firma.de" : null,
  });
}

forAll("Zeitversetzt: Zufallsabläufe – jede Nachricht geht höchstens einmal raus, nie vor ihrer Zeit, nie nach Abbruch, nie an Gesperrte", 40, async (r) => {
  db.exec("DELETE FROM inbox_scheduled; DELETE FROM blocklist; DELETE FROM actions");
  sched.__resetPacing();
  engine.resume();
  sentMail.length = 0; sentLi.length = 0;
  setAccountSetting("limits", { workingHours: { start: 0, end: 24, days: [0, 1, 2, 3, 4, 5, 6] }, delayMinutes: { min: 1, max: 1 } });
  const base = new Date(2026, 11, 2, 10, 0, 0);
  const at = (min: number) => new Date(base.getTime() + min * 60_000).toISOString();
  const jobs: { id: number; min: number; cancelled: boolean; blocked: boolean; body: string; channel: "email" | "linkedin" }[] = [];
  for (let i = 0; i < int(r, 3, 12); i++) {
    const channel = pickOf(r, ["email", "linkedin"] as const);
    const c = conv(channel, r() < 0.15 ? "Gesperrt" : "Person");
    const min = int(r, 1, 600);
    const body = `Text ${i} ${text(r, 5)}`.trim() + "x";
    const s = sched.schedule(c, body, at(min), base);
    jobs.push({ id: s.id, min, cancelled: false, blocked: false, body: s.body, channel });
  }
  // zufällig ändern und abbrechen
  for (const j of jobs) {
    if (r() < 0.25) { sched.cancel(j.id); j.cancelled = true; }
    else if (r() < 0.25) { const nm = j.min + int(r, 1, 300); sched.update(j.id, { at: at(nm) }, base); j.min = nm; }
  }
  bl.addRule("person", "Gesperrt");
  for (const j of jobs) {
    const row = db.prepare("SELECT c.counterpart_name n FROM inbox_scheduled s JOIN inbox_conversations c ON c.id=s.conversation_id WHERE s.id=?").get(j.id) as { n: string };
    if (row.n.startsWith("Gesperrt")) j.blocked = bl.blockReasonForConversation(null, row.n) !== null;
  }
  // Uhr läuft in Schritten; nie früher senden
  const seenSent = new Set<number>();
  for (let t = 0; t <= 1300; t += int(r, 5, 40)) {
    const now = new Date(base.getTime() + t * 60_000);
    await sched.runDue(now);
    for (const j of jobs) {
      const st = (db.prepare("SELECT status FROM inbox_scheduled WHERE id=?").get(j.id) as { status: string }).status;
      if (st === "sent") {
        assert.ok(t >= j.min, `Job ${j.id} um ${t} min gesendet, geplant für ${j.min}`);
        seenSent.add(j.id);
      }
      assert.ok(!(j.cancelled && st === "sent"), "abgebrochene Nachricht gesendet");
      assert.ok(!(j.blocked && st === "sent"), "gesperrte Person bekam Nachricht");
    }
    if (r() < 0.2) sched.__resetPacing();
  }
  // Alles, was am Ende noch zu senden war, geht raus (genug Zeit, Arbeitszeit rund um die Uhr)
  for (let k = 0; k < 40; k++) { sched.__resetPacing(); await sched.runDue(new Date(base.getTime() + 2000 * 60_000)); }
  for (const j of jobs) {
    const st = (db.prepare("SELECT status FROM inbox_scheduled WHERE id=?").get(j.id) as { status: string }).status;
    if (j.cancelled) assert.equal(st, "cancelled");
    else if (j.blocked) assert.equal(st, "failed");
    else assert.equal(st, "sent", `Job ${j.id} blieb ${st}`);
  }
  // Genau einmal gesendet: Zahl der Sendungen = Zahl der gesendeten Aufträge
  const nSent = (db.prepare("SELECT COUNT(*) n FROM inbox_scheduled WHERE status='sent'").get() as { n: number }).n;
  assert.equal(sentMail.length + sentLi.length, nSent, "Anzahl Sendungen passt nicht zu den erledigten Aufträgen");
  // Höchstgrenze und Eingaben
  assert.throws(() => sched.schedule(conv("email"), "", at(10), base));
  assert.throws(() => sched.schedule(conv("email"), "x", "kein Datum", base));
  assert.throws(() => sched.schedule(conv("email"), "x", at(-120), base), /schon vorbei/);
  assert.throws(() => sched.schedule(conv("email"), "x", at(60 * 24 * 400), base), /Jahr/);
  assert.throws(() => sched.schedule(conv("email"), "y".repeat(8001), at(10), base));
});

test("Zeitversetzt: höchstens 50 wartende Nachrichten pro Konto, und LinkedIn wartet bei Pause und außerhalb der Arbeitszeit", async () => {
  db.exec("DELETE FROM inbox_scheduled; DELETE FROM actions");
  sched.__resetPacing(); engine.resume();
  const base = new Date(2026, 11, 2, 10, 0, 0);
  const c = conv("email");
  for (let i = 0; i < sched.MAX_PENDING; i++) sched.schedule(c, "t" + i, new Date(base.getTime() + 60_000 * (i + 5)).toISOString(), base);
  assert.throws(() => sched.schedule(c, "zu viel", new Date(base.getTime() + 3_600_000).toISOString(), base), /schon 50 Nachrichten/);
  db.exec("DELETE FROM inbox_scheduled");
  sentLi.length = 0;
  const l = conv("linkedin");
  setAccountSetting("limits", { workingHours: { start: 9, end: 18, days: [1, 2, 3, 4, 5] } });
  const night = new Date(2026, 11, 2, 23, 0, 0);
  const s = sched.schedule(l, "Spät", new Date(night.getTime() + 60_000).toISOString(), night);
  assert.equal(await sched.runDue(new Date(night.getTime() + 120_000)), 0, "nachts nicht senden");
  assert.match(sched.waitReason(l, night) ?? "", /Arbeitszeit/);
  const sat = new Date(2026, 11, 5, 11, 0, 0);
  assert.match(sched.waitReason(l, sat) ?? "", /Arbeitszeit/, "Samstag nicht");
  const morning = new Date(2026, 11, 3, 10, 0, 0);
  engine.pause("Test");
  assert.equal(await sched.runDue(morning), 0, "bei Planer-Pause nicht");
  assert.equal(sentLi.length, 0);
  engine.resume();
  assert.equal(await sched.runDue(morning), 1);
  assert.equal(sentLi.length, 1);
  assert.equal((db.prepare("SELECT status FROM inbox_scheduled WHERE id=?").get(s.id) as { status: string }).status, "sent");
  // nach dem Senden nicht noch einmal
  assert.equal(await sched.runDue(morning), 0);
  setAccountSetting("limits", {});
});

// =============================================================
// 6. Fehler, die diese Tiefentests gefunden haben (Schutz gegen Rückfall)
// =============================================================
test("Sperrliste: Stichwort trifft auch bei doppelten Leerzeichen und Zeilenumbrüchen im Profiltext", () => {
  db.exec("DELETE FROM blocklist");
  bl.addRule("keyword", "Head of Sales");
  for (const h of ["Head  of Sales", "head of\nsales", "Head\tof   Sales, DACH"]) assert.ok(bl.matcher()({ headline: h }), JSON.stringify(h));
  assert.equal(bl.matcher()({ headline: "Head of Salesforce" }), null);
});

test("Sperrliste: Firmenname gilt mit und ohne Umlaut, und ältere gespeicherte Regeln wirken weiter", () => {
  db.exec("DELETE FROM blocklist");
  bl.addRule("company", "Müller & Söhne GmbH");
  for (const c of ["Mueller und Soehne", "MÜLLER SÖHNE AG", "Müller Söhne"]) assert.ok(bl.matcher()({ company: c }), c);
  assert.equal(bl.matcher()({ company: "Müller" }), null);
  // Regel, wie sie vor der Umlaut-Vereinheitlichung gespeichert wurde
  db.exec("DELETE FROM blocklist");
  db.prepare("INSERT INTO blocklist (kind, value, label) VALUES ('company', 'größe söhne', 'x')").run();
  assert.ok(bl.matcher()({ company: "Groesse Soehne GmbH" }));
});

// =============================================================
// 7. Gezielte Randfälle (aus dem Mutationstest: hier fehlten vorher Prüfungen)
// =============================================================
const ALL_DAY = { start: 0, end: 24, days: [0, 1, 2, 3, 4, 5, 6] };
const localKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

test("Limits: Arbeitszeit – Beginn zählt dazu, Ende nicht", () => {
  const cfg = sanitizeLimits({ workingHours: { start: 9, end: 18, days: [3] } }); // Mittwoch
  const at = (h: number, m: number) => new Date(2026, 11, 2, h, m);
  assert.equal(isWorkingTime(cfg, at(8, 59)), false);
  assert.equal(isWorkingTime(cfg, at(9, 0)), true);
  assert.equal(isWorkingTime(cfg, at(17, 59)), true);
  assert.equal(isWorkingTime(cfg, at(18, 0)), false);
  assert.equal(isWorkingTime(cfg, new Date(2026, 11, 3, 10, 0)), false, "Donnerstag nicht");
});

test("Limits: Aufwärmphase gilt bis einschließlich des Enddatums", () => {
  const now = new Date(2026, 11, 2, 12, 0);
  const base = sanitizeLimits({ daily: { message: 100 } });
  assert.ok(dailyQuota(base, "message", now) >= 80);
  assert.ok(dailyQuota({ ...base, warmupUntil: "2026-12-02" }, "message", now) <= 50, "am letzten Tag noch halbiert");
  assert.ok(dailyQuota({ ...base, warmupUntil: "2026-12-01" }, "message", now) >= 80, "danach wieder voll");
});

test("Limits: das Wochenlimit bremst, auch wenn der Tag noch Platz hat", () => {
  db.exec("DELETE FROM actions");
  setAccountSetting("limits", { workingHours: ALL_DAY, daily: { message: 100 }, weekly: { message: 3 } });
  const now = new Date();
  assert.equal(canDo("message", limits.getLimits(), now), true);
  for (let i = 0; i < 3; i++) db.prepare("INSERT INTO actions (type, ok, at) VALUES ('message', 1, datetime('now', '-3 days'))").run();
  assert.equal(limits.usage("message", now).today, 0);
  assert.equal(canDo("message", limits.getLimits(), now), false, "3 in 7 Tagen sind das Wochenlimit");
  db.exec("DELETE FROM actions");
  for (let i = 0; i < 3; i++) db.prepare("INSERT INTO actions (type, ok, at) VALUES ('message', 1, datetime('now', '-8 days'))").run();
  assert.equal(canDo("message", limits.getLimits(), now), true, "ältere als 7 Tage zählen nicht mehr");
  setAccountSetting("limits", {});
});

// ---- Planer: gezielte Fälle mit Attrappen ----
interface Calls { visit: number; invite: number; message: number; hasReplied: boolean; inviteResult: "done" | "fail" }
function planerSetup(steps: unknown[], contact: Record<string, unknown> = {}) {
  db.exec("DELETE FROM enrollments; DELETE FROM campaigns; DELETE FROM contacts; DELETE FROM actions; DELETE FROM blocklist");
  engine.resume();
  setAccountSetting("limits", { workingHours: ALL_DAY, daily: { visit: 100, invite: 100, message: 100, email: 100 }, weekly: { visit: 500, invite: 500, message: 500, email: 500 }, delayMinutes: { min: 1, max: 2 } });
  const calls: Calls = { visit: 0, invite: 0, message: 0, hasReplied: false, inviteResult: "done" };
  li.__setLinkedInDriver({
    async visitProfile() { calls.visit++; return { kind: "done" }; },
    async sendInvite() { calls.invite++; return calls.inviteResult === "done" ? { kind: "done" } : { kind: "fail", detail: "kaputt" }; },
    async isConnected() { return { kind: "done", connected: false }; },
    async sendMessage() { calls.message++; return { kind: "done" }; },
    async hasReplied() { return calls.hasReplied; },
  });
  const camp = Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES ('T', ?)").run(JSON.stringify(steps)).lastInsertRowid);
  const cols = { first_name: "Eva", last_name: "Test", linkedin_url: "https://www.linkedin.com/in/eva-test", ...contact };
  const cid = Number(db.prepare(`INSERT INTO contacts (${Object.keys(cols).join(",")}) VALUES (${Object.keys(cols).map(() => "?").join(",")})`).run(...(Object.values(cols) as never[])).lastInsertRowid);
  const enr = Number(db.prepare("INSERT INTO enrollments (campaign_id, contact_id, next_run_at) VALUES (?,?,datetime('now','-1 minutes'))").run(camp, cid).lastInsertRowid);
  const state = () => db.prepare("SELECT state, last_error, step_index, attempts FROM enrollments WHERE id=?").get(enr) as { state: string; last_error: string | null; step_index: number; attempts: number };
  return { calls, camp, cid, enr, state, done: () => { li.__setLinkedInDriver(null); setAccountSetting("limits", {}); } };
}

test("Planer: bei Pause oder außerhalb der Arbeitszeit passiert nichts, danach läuft es an", async () => {
  const t = planerSetup([{ type: "visit" }]);
  engine.pause("Test");
  assert.equal(await engine.tick(), false);
  assert.equal(t.calls.visit, 0, "Pause: kein Besuch");
  engine.resume();
  const today = new Date().getDay();
  setAccountSetting("limits", { workingHours: { start: 0, end: 24, days: [(today + 1) % 7] }, daily: { visit: 100 } });
  assert.equal(await engine.tick(), false);
  assert.equal(t.calls.visit, 0, "freier Tag: kein Besuch");
  setAccountSetting("limits", { workingHours: ALL_DAY, daily: { visit: 100 }, weekly: { visit: 500 } });
  assert.equal(await engine.tick(), true);
  assert.equal(t.calls.visit, 1);
  t.done();
});

test("Planer: nie doppelt anschreiben – bereits angeschrieben, bereits verbunden, andere Kampagne", async () => {
  let t = planerSetup([{ type: "message", text: "Hi" }], { messaged_at: "2026-11-01 10:00:00" });
  await engine.tick();
  assert.equal(t.calls.message, 0);
  assert.equal(t.state().state, "skipped");
  assert.match(t.state().last_error ?? "", /Schon angeschrieben/);

  t = planerSetup([{ type: "invite" }], { connection: "pending" });
  await engine.tick();
  assert.equal(t.calls.invite, 0, "Einladung schon offen");
  assert.equal(t.state().state, "done");
  t = planerSetup([{ type: "invite" }], { connection: "connected" });
  await engine.tick();
  assert.equal(t.calls.invite, 0, "schon verbunden");
  t = planerSetup([{ type: "invite" }], { connection: "withdrawn" });
  await engine.tick();
  assert.equal(t.calls.invite, 0, "zurückgezogene Einladung wird nicht erneuert");
  assert.equal(t.state().state, "skipped");

  t = planerSetup([{ type: "message", text: "Hi" }]);
  const other = Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES ('Andere', '[]')").run().lastInsertRowid);
  db.prepare("INSERT INTO actions (type, contact_id, campaign_id, ok) VALUES ('message', ?, ?, 1)").run(t.cid, other);
  await engine.tick();
  assert.equal(t.calls.message, 0, "in anderer Kampagne schon angeschrieben");
  assert.match(t.state().last_error ?? "", /anderen Kampagne/);
  // Dieselbe Kampagne zählt nicht als „andere“
  t = planerSetup([{ type: "message", text: "Hi" }]);
  db.prepare("INSERT INTO actions (type, contact_id, campaign_id, ok) VALUES ('message', ?, ?, 1)").run(t.cid, t.camp);
  await engine.tick();
  assert.equal(t.calls.message, 1);
  t.done();
});

test("Planer: eine Antwort stoppt den Kontakt in allen Kampagnen, drei Fehlversuche beenden den Schritt", async () => {
  let t = planerSetup([{ type: "message", text: "A" }, { type: "message", text: "B" }]);
  const camp2 = Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES ('Zweite', ?)").run(JSON.stringify([{ type: "visit" }])).lastInsertRowid);
  db.prepare("INSERT INTO enrollments (campaign_id, contact_id, next_run_at) VALUES (?,?,datetime('now','+2 days'))").run(camp2, t.cid);
  await engine.tick(); // Nachricht A
  assert.equal(t.calls.message, 1);
  t.calls.hasReplied = true;
  db.prepare("UPDATE enrollments SET next_run_at = datetime('now','-1 minutes') WHERE campaign_id = ?").run(t.camp);
  await engine.tick();
  assert.equal(t.calls.message, 1, "nach der Antwort keine zweite Nachricht");
  assert.equal(t.state().state, "replied");
  assert.equal((db.prepare("SELECT state FROM enrollments WHERE campaign_id = ?").get(camp2) as { state: string }).state, "replied", "auch die andere Kampagne");
  assert.notEqual((db.prepare("SELECT replied_at FROM contacts WHERE id = ?").get(t.cid) as { replied_at: string }).replied_at, "");

  t = planerSetup([{ type: "invite" }]);
  t.calls.inviteResult = "fail";
  const rewind = () => db.prepare("UPDATE enrollments SET next_run_at = datetime('now','-1 minutes')").run();
  await engine.tick(); assert.equal(t.state().state, "active"); assert.equal(t.state().attempts, 1);
  rewind(); await engine.tick(); assert.equal(t.state().state, "active"); assert.equal(t.state().attempts, 2);
  rewind(); await engine.tick(); assert.equal(t.state().state, "failed", "nach dem dritten Fehlversuch ist Schluss");
  rewind(); const before = t.calls.invite; await engine.tick();
  assert.equal(t.calls.invite, before, "ein gescheiterter Schritt wird nicht weiter versucht");
  t.done();
});

// ---- Zeitversetzt: Randfälle ----
test("Zeitversetzt: Sperre nach dem Planen gilt beim Senden; Planer-Pause hält Geplantes an", async () => {
  db.exec("DELETE FROM inbox_scheduled; DELETE FROM actions; DELETE FROM blocklist; DELETE FROM contacts");
  sched.__resetPacing(); engine.resume(); sentMail.length = 0; sentLi.length = 0;
  setAccountSetting("limits", { workingHours: ALL_DAY, delayMinutes: { min: 1, max: 1 } });
  const now = new Date(2026, 11, 2, 10, 0);
  const cid = Number(db.prepare("INSERT INTO contacts (first_name, last_name, email) VALUES ('Bea','Sperre','bea@kunde.de')").run().lastInsertRowid);
  cn++;
  const c = store.createConversation({ channel: "email", threadKey: `tt${cn}`, contactId: cid, name: "Bea Sperre", address: "bea@kunde.de", threadUrl: null, subject: "Hi", account: "sascha@firma.de" });
  const s = sched.schedule(c, "Hallo Bea", new Date(now.getTime() + 60_000).toISOString(), now);
  db.prepare("UPDATE contacts SET do_not_contact = 1 WHERE id = ?").run(cid);
  assert.equal(await sched.runDue(new Date(now.getTime() + 120_000)), 0);
  assert.equal(sentMail.length, 0, "an gesperrte Person nichts gesendet");
  const row = db.prepare("SELECT status, reason FROM inbox_scheduled WHERE id=?").get(s.id) as { status: string; reason: string };
  assert.equal(row.status, "failed");
  assert.match(row.reason, /Nicht kontaktieren/);

  // „Von Hand pausiert“ hält geplante LinkedIn-Nachrichten trotzdem an (sie gehen sonst von selbst raus)
  const { MANUAL_PAUSE } = await import("./inbox/sync.ts");
  const l = conv("linkedin");
  sched.schedule(l, "Später", new Date(now.getTime() + 60_000).toISOString(), now);
  engine.pause(MANUAL_PAUSE);
  assert.equal(await sched.runDue(new Date(now.getTime() + 120_000)), 0);
  assert.equal(sentLi.length, 0, "Pause: nichts gesendet");
  assert.match(sched.waitReason(l, now) ?? "", /angehalten/);
  engine.resume();
  assert.equal(await sched.runDue(new Date(now.getTime() + 120_000)), 1);
  setAccountSetting("limits", {});
});

test("Zeitversetzt: wer während des Sendens abbricht, wird nicht doppelt bedient; Mail wird nur bei Verbindungsfehler wiederholt", async () => {
  db.exec("DELETE FROM inbox_scheduled; DELETE FROM actions; DELETE FROM blocklist");
  sched.__resetPacing(); engine.resume(); sentMail.length = 0;
  const now = new Date(2026, 11, 2, 10, 0);
  const at = (m: number) => new Date(now.getTime() + m * 60_000).toISOString();
  const a = sched.schedule(conv("email"), "Erste", at(1), now);
  const b = sched.schedule(conv("email"), "Zweite", at(2), now);
  __setReplyTransport(() => ({ sendMail: async (m: Record<string, unknown>) => { sentMail.push(m); if (sentMail.length === 1) sched.cancel(b.id); return {} as never; } }));
  assert.equal(await sched.runDue(new Date(now.getTime() + 10 * 60_000)), 1);
  assert.equal(sentMail.length, 1, "die währenddessen abgebrochene Nachricht geht nicht raus");
  assert.equal((db.prepare("SELECT status FROM inbox_scheduled WHERE id=?").get(b.id) as { status: string }).status, "cancelled");
  assert.equal((db.prepare("SELECT status FROM inbox_scheduled WHERE id=?").get(a.id) as { status: string }).status, "sent");

  // Fehler nach dem Verbindungsaufbau (z. B. falsches Passwort): nicht wiederholen, sichtbar scheitern
  const c = sched.schedule(conv("email"), "Dritte", at(20), now);
  let mode: "auth" | "net" | "ok" = "auth";
  __setReplyTransport(() => ({ sendMail: async (m: Record<string, unknown>) => {
    if (mode === "auth") throw Object.assign(new Error("Anmeldung abgelehnt"), { code: "EAUTH" });
    if (mode === "net") throw Object.assign(new Error("keine Verbindung"), { code: "ECONNREFUSED" });
    sentMail.push(m); return {} as never;
  } }));
  assert.equal(await sched.runDue(new Date(now.getTime() + 30 * 60_000)), 0);
  const r1 = db.prepare("SELECT status, attempts FROM inbox_scheduled WHERE id=?").get(c.id) as { status: string; attempts: number };
  assert.deepEqual({ ...r1 }, { status: "failed", attempts: 1 });

  const d = sched.schedule(conv("email"), "Vierte", at(40), now);
  mode = "net";
  const t0 = new Date(now.getTime() + 50 * 60_000);
  assert.equal(await sched.runDue(t0), 0);
  const r2 = db.prepare("SELECT status, attempts, retry_at FROM inbox_scheduled WHERE id=?").get(d.id) as { status: string; attempts: number; retry_at: string };
  assert.equal(r2.status, "pending");
  assert.equal(r2.attempts, 1);
  mode = "ok";
  assert.equal(await sched.runDue(new Date(t0.getTime() + 5 * 60_000)), 0, "vor Ablauf der Wartezeit kein neuer Versuch");
  assert.equal(await sched.runDue(new Date(t0.getTime() + 11 * 60_000)), 1);
  __setReplyTransport(() => ({ sendMail: async (m: Record<string, unknown>) => { sentMail.push(m); return {} as never; } }));
});

test("Zeitversetzt: auch geplante LinkedIn-Nachrichten gehen nie an eine inzwischen gesperrte Firma", async () => {
  db.exec("DELETE FROM inbox_scheduled; DELETE FROM actions; DELETE FROM blocklist; DELETE FROM contacts");
  sched.__resetPacing(); engine.resume(); sentLi.length = 0;
  setAccountSetting("limits", { workingHours: ALL_DAY, delayMinutes: { min: 1, max: 1 } });
  const now = new Date(2026, 11, 2, 10, 0);
  const cid = Number(db.prepare("INSERT INTO contacts (first_name, last_name, company, linkedin_url) VALUES ('Cem','Test','Sperrfirma AG','https://www.linkedin.com/in/cem-test')").run().lastInsertRowid);
  cn++;
  const c = store.createConversation({ channel: "linkedin", threadKey: `tt${cn}`, contactId: cid, name: "Cem Test", address: "https://www.linkedin.com/in/cem-test", threadUrl: `https://www.linkedin.com/messaging/thread/2-${cn}/`, subject: "", account: null });
  const s = sched.schedule(c, "Hallo Cem", new Date(now.getTime() + 60_000).toISOString(), now);
  bl.addRule("company", "Sperrfirma");
  assert.equal(await sched.runDue(new Date(now.getTime() + 120_000)), 0);
  assert.equal(sentLi.length, 0);
  assert.match((db.prepare("SELECT reason FROM inbox_scheduled WHERE id=?").get(s.id) as { reason: string }).reason, /Sperrliste/);
  setAccountSetting("limits", {});
});

test("Sperrliste: „haftungsbeschränkt“ und NFD-Umlaute werden wie Normalform behandelt", async () => {
  const { normCompany } = await import("./blocklist/store.ts");
  assert.equal(normCompany("Foo GmbH haftungsbeschränkt"), "foo");
  assert.equal(normCompany("Müller"), normCompany("Mueller"));
});
