import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { db } from "../db.ts";
import { insights } from "../insights/routes.ts";
import { addDays, dayKey, ensureWeeklyReport, storedWeek } from "./report.ts";
import { buildPdf, buildReportData, cell, latin, niceMax, parsePeriod, toCsv } from "./export.ts";
import { reportsRouter } from "./routes.ts";

const act = (type: string, ok: number, day: string, contact: number | null, camp: number | null, detail: string | null = null) =>
  db.prepare("INSERT INTO actions (type, ok, detail, contact_id, campaign_id, at) VALUES (?,?,?,?,?,?)").run(type, ok, detail, contact, camp, `${day} 10:00:00`);

beforeEach(() => {
  for (const t of ["actions", "enrollments", "appointments", "weekly_reports", "campaigns", "contacts"]) db.exec(`DELETE FROM ${t}`);
  for (const i of [1, 2, 3]) db.prepare("INSERT INTO contacts (id, first_name, linkedin_url) VALUES (?,?,?)").run(i, "K" + i, "https://x/" + i);
  db.prepare("INSERT INTO campaigns (id, name, steps_json) VALUES (1,'=HYPERLINK(\"x\")','[]'),(2,'Messe; \"Herbst\"','[]')").run();
  db.prepare("INSERT INTO enrollments (campaign_id, contact_id, state) VALUES (1,1,'active'),(1,2,'replied'),(2,3,'active')").run();
});

const today = () => dayKey(new Date());

test("Zeitraum: ungültig, verkehrt, Zukunft und über ein Jahr werden abgelehnt", () => {
  const t = today();
  assert.deepEqual(parsePeriod(addDays(t, -6), t), { from: addDays(t, -6), to: t });
  assert.throws(() => parsePeriod("kaputt", t));
  assert.throws(() => parsePeriod(t, addDays(t, -1)));
  assert.throws(() => parsePeriod(t, addDays(t, 1)));
  assert.throws(() => parsePeriod(addDays(t, -400), t));
  assert.doesNotThrow(() => parsePeriod(addDays(t, -365), t));
});

test("Tagesverlauf und Summen stimmen mit der Oberfläche überein", () => {
  const t = today(), d = (n: number) => addDays(t, -n);
  act("invite", 1, d(1), 1, 1); act("message", 1, d(1), 2, 1); act("email", 1, t, 3, 2);
  act("invite", 0, d(2), 3, 2, "Captcha"); act("reply_detected", 1, t, 2, 1);
  const data = buildReportData({ from: d(6), to: t });
  assert.equal(data.daily.length, 7);
  assert.equal(data.daily.reduce((s, r) => s + r.sent, 0), 3);
  assert.equal(data.daily.at(-1)!.replied, 1);
  assert.equal(data.daily.find((r) => r.day === d(2))!.errors, 1);
  const ins = insights(7);
  assert.equal(data.total.sent.invite + data.total.sent.message + data.total.sent.email, ins.sent.invite + ins.sent.message + ins.sent.email);
  assert.equal(data.total.replied, ins.replied);
});

test("CSV: Semikolon, Dezimalkomma, BOM, entschärfte Formeln, passende Zeilen", () => {
  const t = today();
  act("message", 1, t, 1, 1); act("message", 1, t, 2, 1); act("reply_detected", 1, t, 1, 1);
  const data = buildReportData({ from: t, to: t });
  const csv = toCsv(data, "kampagnen");
  assert.ok(csv.startsWith("﻿Kampagne;Status;"));
  const lines = csv.trim().split("\r\n");
  assert.equal(lines.length, 1 + 2 + 1); // Kopf, 2 Kampagnen, Gesamt
  assert.ok(lines.some((l) => l.startsWith("\"'=HYPERLINK")), "Formel muss entschärft sein");
  assert.ok(lines.some((l) => l.startsWith('"Messe; ""Herbst"""')));
  const k1 = lines.find((l) => l.includes("HYPERLINK"))!;
  assert.ok(k1.includes(";50;"), "Antwortquote 50 %"); // 1 von 2
  assert.equal(lines.at(-1)!.split(";")[0], "Gesamt");
  const tage = toCsv(data, "tage").trim().split("\r\n");
  assert.equal(tage.length, 2);
  assert.match(tage[1], /^\d{2}\.\d{2}\.\d{4};2;1;0$/);
  assert.equal(cell("a;b"), '"a;b"'); assert.equal(cell("-5"), "'-5"); assert.equal(cell(-5), "-5");
});

test("Achse: runde Schritte", () => {
  assert.deepEqual(niceMax(0), { top: 4, step: 1 });
  assert.deepEqual(niceMax(37), { top: 40, step: 10 });
  assert.deepEqual(niceMax(7), { top: 8, step: 2 });
});

test("PDF entsteht, ist gültig und wächst über mehrere Seiten mit vielen Kampagnen", async () => {
  const t = today();
  act("message", 1, t, 1, 1);
  const small = await buildPdf(buildReportData({ from: addDays(t, -29), to: t }));
  assert.equal(small.subarray(0, 5).toString(), "%PDF-");
  assert.ok(small.toString("latin1").includes("/Type /Pages"));
  for (let i = 10; i < 70; i++) db.prepare("INSERT INTO campaigns (id, name, steps_json) VALUES (?,?,'[]')").run(i, `Kampagne mit sehr langem Namen für die Kürzung ${i} äöüß`);
  const big = await buildPdf(buildReportData({ from: addDays(t, -364), to: t }));
  const pages = (b: Buffer) => (b.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length;
  assert.ok(pages(big) >= 2 && pages(big) > pages(small));
});

test("A/B-Test erscheint im Bericht", () => {
  const steps = [{ type: "message", text: "A", textB: "B" }];
  db.prepare("UPDATE campaigns SET steps_json = ? WHERE id = 1").run(JSON.stringify(steps));
  const t = today();
  const data = buildReportData({ from: t, to: t });
  assert.equal(data.ab.length, 1);
  assert.equal(data.ab[0].id, 1);
});

test("Schnittstelle: Export-Anfragen mit falschem Zeitraum geben 400, gültige liefern Datei", async () => {
  const route = (p: string) => (reportsRouter as any).stack.find((l: any) => l.route?.path === p).route.stack[0].handle;
  const call = async (path: string, query: any) => {
    const r: any = { code: 200, headers: {} as Record<string, string> };
    const res = { setHeader: (k: string, v: string) => (r.headers[k] = v), send: (b: any) => (r.body = b), status: (c: number) => ({ json: (o: any) => { r.code = c; r.body = o; } }), json: (o: any) => (r.body = o) };
    await route(path)({ query }, res);
    return r;
  };
  const t = today();
  assert.equal((await call("/api/reports/export.csv", { from: t, to: "x" })).code, 400);
  assert.equal((await call("/api/reports/export.pdf", { from: t, to: addDays(t, 1) })).code, 400);
  assert.equal((await call("/api/reports/range", { from: t, to: "kaputt" })).code, 400);
  const csv = await call("/api/reports/export.csv", { from: t, to: t, art: "tage" });
  assert.match(csv.headers["Content-Disposition"], /attachment; filename="bericht-tage-[\d-]+_bis_[\d-]+\.csv"/);
  const pdf = await call("/api/reports/export.pdf", { from: t, to: t });
  assert.equal(pdf.headers["Content-Type"], "application/pdf");
  assert.equal((pdf.body as Buffer).subarray(0, 4).toString(), "%PDF");
});

test("Antworten je Tag: eine Person zählt nur einmal, die Tage ergeben die Summe", () => {
  const t = today();
  act("reply_detected", 1, addDays(t, -2), 1, 1); act("reply_detected", 1, t, 1, 1); act("reply_detected", 1, t, 2, 1);
  const data = buildReportData({ from: addDays(t, -3), to: t });
  assert.equal(data.daily.reduce((s, r) => s + r.replied, 0), 2);
  assert.equal(data.total.replied, 2);
});

test("Gespeicherte Woche: Export zeigt dieselben Zahlen wie der gespeicherte Bericht, auch wenn sich Daten später ändern", async () => {
  act("invite", 1, "2026-12-02", 1, 1);
  await ensureWeeklyReport(new Date(2026, 11, 7, 9), false);
  assert.ok(storedWeek("2026-11-30"));
  act("invite", 1, "2026-12-03", 2, 1); // nachträglich
  const data = buildReportData({ from: "2026-11-30", to: "2026-12-06" });
  assert.equal(data.total.sent.invite, 1);
  assert.equal(data.campaigns.find((k) => k.id === 1)!.invited, 1);
});

test("PDF-Schrift: Zeichen außerhalb Latin-1 werden ersetzt, deutsche bleiben", () => {
  assert.equal(latin("🚀 Messe Ärger–Süß"), "? Messe Ärger–Süß".replace("–", "–"));
});
