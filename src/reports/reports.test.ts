import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { db } from "../db.ts";
import { insights } from "../insights/routes.ts";
import { addDays, buildWeek, compare, dayKey, ensureWeeklyReport, metrics, mondayOf, storedWeek, validDay } from "./report.ts";
import { reportsRouter } from "./routes.ts";

const sql = (d: string) => `${d} 10:00:00`; // 10 Uhr UTC liegt in jeder Zeitzone am selben Kalendertag
const act = (type: string, ok: number, day: string, contact: number | null, camp: number | null, detail: string | null = null) =>
  db.prepare("INSERT INTO actions (type, ok, detail, contact_id, campaign_id, at) VALUES (?,?,?,?,?,?)").run(type, ok, detail, contact, camp, sql(day));

beforeEach(() => {
  for (const t of ["actions", "enrollments", "appointments", "weekly_reports", "campaigns", "contacts"]) db.exec(`DELETE FROM ${t}`);
  for (const i of [1, 2, 3]) db.prepare("INSERT INTO contacts (id, first_name, linkedin_url) VALUES (?,?,?)").run(i, "K" + i, "https://x/" + i);
  db.prepare("INSERT INTO campaigns (id, name, steps_json) VALUES (1,'A','[]'),(2,'B','[]')").run();
  db.prepare("INSERT INTO enrollments (campaign_id, contact_id, state) VALUES (1,1,'active'),(1,2,'replied'),(2,3,'failed')").run();
});

test("Daten-Helfer: Montag, Tage verschieben, Datumsprüfung", () => {
  assert.equal(mondayOf(new Date(2026, 11, 1, 20)), "2026-11-30"); // Dienstag
  assert.equal(mondayOf(new Date(2026, 11, 6, 3)), "2026-11-30"); // Sonntag
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-30", -1), "2026-03-29"); // Sommerzeit-Sprung
  assert.ok(validDay("2026-02-28") && !validDay("2026-02-30") && !validDay("x") && !validDay(5));
});

test("Zahlen stimmen mit der Auswertung der Übersicht überein (7 Tage, je Kampagne)", () => {
  const today = dayKey(new Date());
  const d = (n: number) => addDays(today, -n);
  act("invite", 1, d(1), 1, 1); act("invite", 1, d(2), 2, 1); act("invite", 1, d(2), 3, 2);
  act("visit", 1, d(0), 1, 1, "Einladung angenommen"); act("visit", 1, d(0), 3, 2, "Profil besucht");
  act("message", 1, d(0), 1, 1); act("email", 1, d(1), 2, 1); act("message", 1, d(3), 3, 2);
  act("reply_detected", 1, d(0), 1, 1);
  act("invite", 0, d(1), 2, 1, "Zeitüberschreitung"); // Fehler zählt nicht als gesendet
  act("invite", 1, d(20), 1, 1); // außerhalb
  const m = metrics(d(6), today);
  const i = insights(7);
  assert.deepEqual(m.sent, i.sent);
  assert.equal(m.invited, i.invited); assert.equal(m.accepted, i.accepted); assert.equal(m.acceptRate, i.acceptRate);
  assert.equal(m.messaged, i.messaged); assert.equal(m.replied, i.replied); assert.equal(m.replyRate, i.replyRate);
  assert.equal(m.errors, 1);
  const c = metrics(d(6), today, 1), ci = insights(7, 1);
  assert.deepEqual(c.sent, ci.sent); assert.equal(c.accepted, ci.accepted); assert.equal(c.replied, ci.replied);
});

test("Kampagnenvergleich: Zeilen je Kampagne, nach Antworten sortiert, Termine über die Kontakte", () => {
  const today = dayKey(new Date());
  act("message", 1, today, 3, 2); act("reply_detected", 1, today, 3, 2); act("reply_detected", 1, today, 2, 1); act("reply_detected", 1, today, 1, 1);
  db.prepare("INSERT INTO appointments (title, contact_id, status) VALUES ('T', 3, 'confirmed'), ('U', 3, 'cancelled')").run();
  const rows = compare(addDays(today, -6), today);
  assert.deepEqual(rows.map((r) => r.name), ["A", "B"]); // A hat 2 Antworten, B 1
  assert.equal(rows[0].replied, 2); assert.equal(rows[1].replied, 1);
  assert.equal(rows[0].appointments, 0); assert.equal(rows[1].appointments, 1); // abgesagt zählt nicht
  assert.equal(rows[0].enrolled, 2); assert.equal(rows[0].running, 1); assert.equal(rows[1].stopped, 1);
});

test("Wochenbericht: Woche Mo bis So mit Vergleichswoche und Fehlern", () => {
  const now = new Date(2026, 11, 7, 9, 0); // Montag 7.12.2026
  const last = "2026-11-30";
  act("invite", 1, "2026-12-02", 1, 1); act("invite", 0, "2026-12-03", 2, 1, "Captcha"); act("invite", 0, "2026-12-04", 3, 2, "Captcha");
  act("invite", 1, "2026-11-25", 1, 1); act("invite", 1, "2026-11-26", 2, 1); // Vorwoche
  act("invite", 1, "2026-12-07", 1, 1); // gehört schon zur neuen Woche
  const r = buildWeek(last, now);
  assert.equal(r.partial, false);
  assert.equal(r.to, "2026-12-06");
  assert.equal(r.current.sent.invite, 1); assert.equal(r.previous.sent.invite, 2);
  assert.deepEqual(r.errors.map((e) => ({ ...e })), [{ type: "invite", detail: "Captcha", n: 2 }]);
  assert.equal(buildWeek("2026-12-07", now).partial, true);
});

test("Wöchentlicher Bericht entsteht einmal, erst ab 8 Uhr, und meldet sich nicht für alte Wochen", async () => {
  act("invite", 1, "2026-12-02", 1, 1);
  assert.equal(await ensureWeeklyReport(new Date(2026, 11, 7, 7, 59), false), null); // zu früh
  const rep = await ensureWeeklyReport(new Date(2026, 11, 7, 8, 0), false);
  assert.equal(rep?.weekStart, "2026-11-30");
  assert.equal(storedWeek("2026-11-30")?.current.sent.invite, 1);
  assert.equal(await ensureWeeklyReport(new Date(2026, 11, 7, 12, 0), false), null); // nur einmal
  // später geänderte Daten ändern den gespeicherten Bericht nicht
  act("invite", 1, "2026-12-03", 2, 1);
  assert.equal(storedWeek("2026-11-30")?.current.sent.invite, 1);
});

test("Schnittstelle: ungültige Wochen werden abgelehnt", async () => {
  const layer = (reportsRouter as any).stack.find((l: any) => l.route?.path === "/api/reports/week").route.stack[0].handle;
  const call = (q: any) => { let out: any, code = 200; layer({ query: q }, { json: (o: any) => (out = o), status: (c: number) => ({ json: (o: any) => { code = c; out = o; } }) }); return { code, out }; };
  assert.equal(call({ start: "2026-12-02" }).code, 400); // kein Montag
  assert.equal(call({ start: "kaputt" }).code, 400);
  assert.equal(call({ start: "2099-01-05" }).code, 400);
  assert.equal(call({}).code, 200);
  assert.equal(call({ start: mondayOf(new Date(2026, 0, 14)) }).code, 200);
});
