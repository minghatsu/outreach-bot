// Randfälle: kaputte Eingaben, Tippfehler, doppelte Klicks, leere und riesige Listen.
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { parseCsv, mapContact, normalizeLinkedInUrl } from "./csv.ts";
import { DEFAULT_LIMITS, sanitizeLimits, dailyQuota, weeklyQuota } from "./limits.ts";
import { validateSteps } from "./sequences.ts";

// ---- Kontaktlisten (CSV) ----
test("CSV: Tabulator als Trenner (Excel-Export) wird erkannt", () => {
  const rows = parseCsv("Vorname\tNachname\tE-Mail\nAnna\tMuster\ta@b.de\n");
  assert.equal(mapContact(rows[0]).email, "a@b.de");
});
test("CSV: leer, nur Leerzeilen, nur Kopfzeile ergeben keine Kontakte", () => {
  assert.deepEqual(parseCsv(""), []);
  assert.deepEqual(parseCsv("\n\r\n  \n"), []);
  assert.deepEqual(parseCsv("a,b,c"), []);
});
test("CSV: zu wenige und zu viele Spalten stürzen nicht ab", () => {
  const rows = parseCsv("a,b\n1\n1,2,3\n");
  assert.deepEqual(rows, [{ a: "1", b: "" }, { a: "1", b: "2" }]);
});
test("CSV: Windows-Zeilenenden, BOM und Zeilenumbruch im Anführungszeichen", () => {
  const rows = parseCsv('﻿first_name,company\r\n"Anna","ACME\nGmbH"\r\n');
  assert.equal(rows[0].first_name, "Anna");
  assert.equal(rows[0].company, "ACME\nGmbH");
});
test("CSV: Kontakt mit gefährlichem Spaltennamen verändert nichts Globales", () => {
  parseCsv("__proto__,constructor\n1,2");
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(Object.getPrototypeOf({}), Object.prototype);
});
test("LinkedIn-Adresse: Handy-Adresse m.linkedin.com wird erkannt", () => {
  assert.equal(normalizeLinkedInUrl("https://m.linkedin.com/in/Anna-M"), "https://www.linkedin.com/in/anna-m/");
});
test("LinkedIn-Adresse: leere oder kaputte Profilnamen werden abgelehnt", () => {
  assert.equal(normalizeLinkedInUrl("https://www.linkedin.com/in/"), "");
  assert.equal(normalizeLinkedInUrl("https://www.linkedin.com/in/%20"), "");
  assert.equal(normalizeLinkedInUrl("https://www.linkedin.com/in/anna%20muster"), "");
  assert.equal(normalizeLinkedInUrl("   "), "");
});
test("LinkedIn-Adresse: Firmen, fremde Seiten und Täuschungen werden abgelehnt", () => {
  for (const u of ["https://www.linkedin.com/company/acme", "https://linkedin.com.evil.example/in/x",
    "https://linkedin.com@evil.example/in/x", "javascript:alert(1)", "https://notlinkedin.com/in/x"]) {
    assert.equal(normalizeLinkedInUrl(u), "", u);
  }
});
test("LinkedIn-Adresse: Anhängsel und Großschreibung werden bereinigt", () => {
  assert.equal(normalizeLinkedInUrl("WWW.LinkedIn.com/in/Anna-M/details/experience/?trk=x#a"), "https://www.linkedin.com/in/anna-m/");
});

// ---- Limits ----
test("Limits: Texte, NaN, negative und riesige Zahlen werden begrenzt", () => {
  const c = sanitizeLimits({
    daily: { invite: "abc", visit: -5, message: 1e9, email: NaN },
    weekly: { invite: null, visit: "30" },
  });
  assert.equal(c.daily.invite, DEFAULT_LIMITS.daily.invite);
  assert.equal(c.daily.visit, 0);
  assert.equal(c.daily.message, 500);
  assert.equal(c.daily.email, DEFAULT_LIMITS.daily.email);
  assert.equal(c.weekly.invite, DEFAULT_LIMITS.weekly.invite);
  assert.equal(c.weekly.visit, 30);
});
test("Limits: Arbeitszeit mit Ende vor Anfang ist eine Schicht über Mitternacht", () => {
  const c = sanitizeLimits({ workingHours: { start: 18, end: 9, days: [1, 1, 9, "x", 3] } });
  assert.equal(c.workingHours.start, 18);
  assert.equal(c.workingHours.end, 9);
  assert.deepEqual(c.workingHours.days, [1, 3]);
  assert.equal(sanitizeLimits({ workingHours: { start: 9, end: 9 } }).workingHours.end, 10);
  assert.equal(sanitizeLimits({ workingHours: { start: 20, end: 0 } }).workingHours.end, 24);
});
test("Limits: ohne gültigen Arbeitstag gelten die Standardtage", () => {
  assert.deepEqual(sanitizeLimits({ workingHours: { days: [] } }).workingHours.days, DEFAULT_LIMITS.workingHours.days);
  assert.deepEqual(sanitizeLimits({ workingHours: { days: [null, "", false, "x"] } }).workingHours.days, DEFAULT_LIMITS.workingHours.days);
});
test("Schritte: übergroße Texte werden abgelehnt", () => {
  assert.throws(() => validateSteps([{ type: "message", text: "a".repeat(20001) }]), /zu lang/);
  assert.throws(() => validateSteps([{ type: "email", subject: "a".repeat(501), text: "t" }]), /zu lang/);
});
test("Limits: Pause mit Höchstwert unter Mindestwert wird geglättet", () => {
  const c = sanitizeLimits({ delayMinutes: { min: 20, max: 2 } });
  assert.ok(c.delayMinutes.max >= c.delayMinutes.min);
  assert.ok(c.delayMinutes.min >= 1);
});
test("Limits: Müll statt Einstellungen ergibt die Standardwerte", () => {
  for (const bad of [null, undefined, "x", 5, [], { daily: "x", workingHours: 3 }]) {
    assert.deepEqual(sanitizeLimits(bad), DEFAULT_LIMITS);
  }
});
test("Limits: Standardwerte bleiben unverändert (Prüfung läuft stabil)", () => {
  assert.deepEqual(sanitizeLimits(DEFAULT_LIMITS), DEFAULT_LIMITS);
  assert.deepEqual(sanitizeLimits(sanitizeLimits({ daily: { invite: 7 } })), sanitizeLimits({ daily: { invite: 7 } }));
});
test("Limits: Aufwärmdatum nur im Format JJJJ-MM-TT", () => {
  assert.equal(sanitizeLimits({ warmupUntil: "morgen" }).warmupUntil, null);
  assert.equal(sanitizeLimits({ warmupUntil: "2026-12-31" }).warmupUntil, "2026-12-31");
});
test("Limits: Tageswert 0 bleibt 0, nie negativ oder über der Grenze", () => {
  const c = sanitizeLimits({ daily: { invite: 0, like: 100000 }, weekly: { invite: 0 } });
  const now = new Date(2026, 11, 2, 10);
  assert.equal(dailyQuota(c, "invite", now), 0);
  assert.equal(weeklyQuota(c, "invite", now), 0);
  assert.ok(dailyQuota(c, "like", now) <= 500);
});

// ---- Kampagnen-Schritte ----
test("Schritte: Wartezeit muss eine sinnvolle Zahl sein", () => {
  for (const days of [NaN, -1, "3", 1e9, null, undefined]) {
    assert.throws(() => validateSteps([{ type: "wait", days }, { type: "visit" }]), /Wartezeit/, String(days));
  }
  assert.doesNotThrow(() => validateSteps([{ type: "wait", days: 0 }, { type: "visit" }]));
  assert.doesNotThrow(() => validateSteps([{ type: "wait", days: 2.5 }]));
});
test("Schritte: Annahme-Wartezeit wird geprüft", () => {
  assert.throws(() => validateSteps([{ type: "invite" }, { type: "wait_accept", maxDays: -2 }]), /Annahme/);
  assert.throws(() => validateSteps([{ type: "invite" }, { type: "wait_accept" }]), /Annahme/);
  assert.doesNotThrow(() => validateSteps([{ type: "invite" }, { type: "wait_accept", maxDays: 14 }]));
});
test("Schritte: Texte, die keine Texte sind, werden abgelehnt", () => {
  assert.throws(() => validateSteps([{ type: "message", text: 123 }]), /Text/);
  assert.throws(() => validateSteps([{ type: "invite", note: { a: 1 } }]), /Text/);
  assert.throws(() => validateSteps([{ type: "email", subject: ["x"], text: "t" }]), /Text/);
});
test("Schritte: leer, null, zu lang und unbekannt", () => {
  assert.throws(() => validateSteps([]), /mindestens einen Schritt/);
  assert.throws(() => validateSteps(null), /mindestens einen Schritt/);
  assert.throws(() => validateSteps([null]), /gibt es nicht/);
  assert.throws(() => validateSteps(Array.from({ length: 51 }, () => ({ type: "visit" }))), /50/);
  assert.throws(() => validateSteps([{ type: "hack" }]), /gibt es nicht/);
});
test("Schritte: Sprünge zurück oder ins Leere sind verboten (keine Schleifen)", () => {
  assert.throws(() => validateSteps([{ type: "visit" }, { type: "if", cond: "accepted", then: 0, else: "end" }]));
  assert.throws(() => validateSteps([{ type: "if", cond: "accepted", then: 99, else: "end" }]));
  assert.throws(() => validateSteps([{ type: "if", cond: "accepted", then: 1.5, else: "end" }, { type: "visit" }]));
  assert.doesNotThrow(() => validateSteps([{ type: "if", cond: "accepted", then: 1, else: "end" }, { type: "visit" }]));
});
test("Schritte: Einladungsnotiz genau 300 Zeichen geht, 301 nicht", () => {
  assert.doesNotThrow(() => validateSteps([{ type: "invite", note: "a".repeat(300) }]));
  assert.throws(() => validateSteps([{ type: "invite", note: "a".repeat(301) }]), /300/);
  assert.throws(() => validateSteps([{ type: "invite", noteB: "a".repeat(301) }]), /300/);
});

// ---- Server: doppelte Klicks, kaputte Anfragen ----
const dir = ".test-data/randfaelle-" + process.pid;
const port = 4200 + (process.pid % 90);
const base = `http://localhost:${port}`;
const child = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
  env: { ...process.env, DATA_DIR: dir, PORT: String(port), REMOTE_HOST: "", OB_SHUTDOWN_TOKEN: "", MAIL_USER: "", MAIL_PASSWORD: "" },
  stdio: ["ignore", "pipe", "pipe"],
});
let out = "";
child.stdout.on("data", (d) => (out += d));
child.stderr.on("data", (d) => (out += d));
after(() => { child.kill(); rmSync(dir, { recursive: true, force: true }); });
const H = { "content-type": "application/json", "x-outreach": "1" };
const post = (p: string, body?: unknown) => fetch(base + p, { method: "POST", headers: H, body: JSON.stringify(body ?? {}) });
const csvPost = (text: string) => fetch(base + "/api/contacts/import", { method: "POST", headers: { "content-type": "text/csv", "x-outreach": "1" }, body: text });
before(async () => {
  for (let i = 0; i < 150; i++) {
    try { if ((await fetch(base + "/api/status")).ok) { await post("/api/pause"); return; } } catch { /* noch nicht bereit */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.fail("Server startet nicht: " + out);
});

test("Server: kaputte Einstellungen werden begrenzt gespeichert", async () => {
  const r = await post("/api/settings", { limits: { daily: { invite: 99999, visit: "x" }, workingHours: { start: 20, end: 24 }, delayMinutes: { min: 50, max: 1 } } });
  assert.equal(r.status, 200);
  const st = await (await fetch(base + "/api/status")).json() as any;
  assert.equal(st.limits.daily.invite, 500);
  assert.equal(st.limits.daily.visit, DEFAULT_LIMITS.daily.visit);
  assert.notEqual(st.limits.workingHours.end, st.limits.workingHours.start);
  assert.ok(st.limits.delayMinutes.max >= st.limits.delayMinutes.min);
  await post("/api/settings/reset-limits");
});
test("Server: Einstellungen mit Müll statt Objekt stürzen nicht ab", async () => {
  for (const body of [{ limits: "x" }, { limits: 5 }, { limits: null }, { linkedinName: 5 }, {}]) {
    assert.equal((await post("/api/settings", body)).status, 200, JSON.stringify(body));
  }
  assert.equal((await fetch(base + "/api/status")).status, 200);
});
test("Server: Aufwärmphase mit Unsinn ergibt ein echtes Datum", async () => {
  for (const days of ["abc", -4, 1e9, null]) {
    const j = await (await post("/api/settings/warmup", { days })).json() as any;
    assert.match(j.warmupUntil, /^\d{4}-\d{2}-\d{2}$/, String(days));
  }
  await post("/api/settings/reset-limits");
});
test("Server: Import ohne Inhalt oder mit Kopfzeile allein legt nichts an", async () => {
  for (const body of ["", "first_name,email\n", "\n\n\n"]) {
    const j = await (await csvPost(body)).json() as any;
    assert.equal(j.imported, 0, JSON.stringify(body));
  }
});
test("Server: Import überspringt kaputte E-Mail-Adressen und doppelte Klicks legen nichts doppelt an", async () => {
  const csv = "first_name,last_name,email,linkedin_url\nA,Eins,keine-adresse,\nB,Zwei,b@example.com,\nC,Drei,,https://m.linkedin.com/in/c-drei\n";
  const first = await (await csvPost(csv)).json() as any;
  assert.equal(first.imported, 2); // Zeile A hat weder gültige E-Mail noch Profil
  assert.equal(first.skipped, 1);
  await Promise.all([csvPost(csv), csvPost(csv)]);
  const list = await (await fetch(base + "/api/contacts")).json() as any[];
  assert.equal(list.filter((c) => c.email === "b@example.com").length, 1);
  assert.equal(list.filter((c) => c.linkedin_url === "https://www.linkedin.com/in/c-drei/").length, 1);
  assert.equal(list.filter((c) => c.email === "keine-adresse").length, 0);
});
test("Server: Kampagne braucht einen echten Namen", async () => {
  for (const name of ["", "   ", null, undefined, { a: 1 }, ["x"], true]) {
    assert.equal((await post("/api/campaigns", { name, steps: [{ type: "visit" }] })).status, 400, JSON.stringify(name));
  }
  const ok = await post("/api/campaigns", { name: "  Test  ", steps: [{ type: "visit" }] });
  assert.equal(ok.status, 200);
  const list = await (await fetch(base + "/api/campaigns")).json() as any[];
  assert.ok(list.some((c) => c.name === "Test"));
});
test("Server: Kampagne mit kaputten Schritten wird abgelehnt, nichts wird gespeichert", async () => {
  const before = ((await (await fetch(base + "/api/campaigns")).json()) as any[]).length;
  const r = await post("/api/campaigns", { name: "Kaputt", steps: [{ type: "wait", days: "x" }] });
  assert.equal(r.status, 400);
  assert.equal(((await (await fetch(base + "/api/campaigns")).json()) as any[]).length, before);
});
test("Server: doppelt auf „Eintragen“ klicken trägt jeden Kontakt nur einmal ein", async () => {
  const camps = await (await fetch(base + "/api/campaigns")).json() as any[];
  const id = camps[0].id;
  const rs = await Promise.all([1, 2, 3].map(() => post(`/api/campaigns/${id}/enroll`, { contactIds: "all" }).then((r) => r.json()))) as any[];
  const total = rs.reduce((n, r) => n + r.enrolled, 0);
  const members = (await (await fetch(base + "/api/campaigns/members")).json() as any[]).filter((m) => m.campaign_id === id);
  assert.equal(members.length, total);
  assert.equal(new Set(members.map((m) => m.contact_id)).size, members.length);
});
test("Server: Eintragen mit unbekannten oder kaputten Kontakt-Nummern trägt nichts ein", async () => {
  const camps = await (await fetch(base + "/api/campaigns")).json() as any[];
  const id = camps[0].id;
  for (const contactIds of [[999999, "x", null, -1], "nein", 5, {}, undefined]) {
    const j = await (await post(`/api/campaigns/${id}/enroll`, { contactIds })).json() as any;
    assert.equal(j.enrolled, 0, JSON.stringify(contactIds));
  }
});
test("Server: unbekannte Kampagnen liefern einen Fehler statt abzustürzen", async () => {
  for (const id of ["99999", "abc", "-1", "1.5"]) {
    assert.equal((await post(`/api/campaigns/${id}/active`, { active: true })).status, 400, id);
    assert.equal((await post(`/api/campaigns/${id}/enroll`, { contactIds: "all" })).status, 400, id);
    assert.equal((await fetch(`${base}/api/campaigns/${id}/enrollments`, { headers: H })).status, 400, id);
  }
});
test("Server: kaputtes JSON gibt einen Fehler zurück und der Server läuft weiter", async () => {
  const r = await fetch(base + "/api/settings", { method: "POST", headers: H, body: "{kaputt" });
  assert.equal(r.status, 400);
  assert.match(((await r.json()) as any).error, /nicht lesbar/);
  assert.equal((await fetch(base + "/api/status")).status, 200);
});
test("Server: Kontaktkarte mit Müll ändert nichts und stürzt nicht ab", async () => {
  const list = await (await fetch(base + "/api/contacts")).json() as any[];
  const id = list[0].id;
  const r = await fetch(`${base}/api/contacts/${id}`, { method: "PATCH", headers: H, body: JSON.stringify({ first_name: { a: 1 }, company: 5, nonsense: "x", email: "a".repeat(5000) }) });
  assert.ok(r.status === 200 || r.status === 400);
  assert.equal((await fetch(base + "/api/status")).status, 200);
  assert.equal((await fetch(`${base}/api/contacts/abc`, { method: "PATCH", headers: H, body: "{}" })).status, 400);
});
