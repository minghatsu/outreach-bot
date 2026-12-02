import express from "express";
import { buildPdf, buildReportData, parsePeriod, toCsv, type CsvKind } from "./export.ts";
import { addDays, buildWeek, compare, dayKey, mondayOf, quotas, reportSettings, saveReportSettings, storedWeek, storedWeeks, validDay, metrics } from "./report.ts";
import { klartext } from "../texte.ts";

/** Berichte (lesend, außer dem Schalter für die Meldung aufs Handy). Schutz übernimmt localOnly. */
export const reportsRouter = express.Router();

const wrap =
  (fn: (req: express.Request) => unknown) =>
  (req: express.Request, res: express.Response) => {
    try { res.json(fn(req) ?? { ok: true }); }
    catch (e) { res.status(400).json({ error: klartext(e) }); }
  };

/** Wochen zur Auswahl: die laufende und alle gespeicherten, neueste zuerst. */
reportsRouter.get("/api/reports/weeks", wrap(() => {
  const cur = mondayOf();
  const weeks = [cur, ...storedWeeks().filter((w) => w !== cur)];
  return { current: cur, weeks, settings: reportSettings() };
}));

/** Ein Wochenbericht. Ohne `start`: laufende Woche. Alte Wochen kommen unverändert aus dem Speicher. */
reportsRouter.get("/api/reports/week", wrap((req) => {
  const q = req.query.start;
  const start = q === undefined ? mondayOf() : q;
  if (!validDay(start)) throw new Error("Das Datum passt nicht. Bitte wähle es im Kalender aus.");
  if (mondayOf(new Date(`${start}T12:00:00`)) !== start) throw new Error("Eine Woche beginnt am Montag. Bitte wähle einen Montag.");
  const cur = mondayOf();
  if (start > cur) throw new Error("Diese Woche hat noch nicht begonnen. Bitte wähle eine frühere Woche.");
  const rep = start === cur ? null : storedWeek(start);
  return { ...(rep ?? buildWeek(start)), quotas: start === cur ? quotas() : undefined };
}));

/** Kampagnenvergleich der letzten 7, 30 oder 90 Tage (heute eingeschlossen). */
reportsRouter.get("/api/reports/compare", wrap((req) => {
  const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
  const to = dayKey(new Date());
  const from = addDays(to, -(days - 1));
  return { days, from, to, total: metrics(from, to), campaigns: compare(from, to), quotas: quotas() };
}));

/**
 * Kampagnenvergleich für einen eigenen Zeitraum (von/bis) mit Tagesverlauf und A/B-Auswertung.
 * Dieselben Zahlen wie der Export.
 */
reportsRouter.get("/api/reports/range", wrap((req) => buildReportData(parsePeriod(req.query.from, req.query.to))));

const stamp = (from: string, to: string) => `${from}_bis_${to}`;
const download = (res: express.Response, name: string, type: string, body: string | Buffer) => {
  res.setHeader("Content-Type", type);
  res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
  res.setHeader("Cache-Control", "no-store");
  res.send(body);
};

/** CSV-Export: art=kampagnen (je Kampagne eine Zeile) oder art=tage (je Tag eine Zeile). */
reportsRouter.get("/api/reports/export.csv", (req, res) => {
  let p;
  try { p = parsePeriod(req.query.from, req.query.to); } catch (e) { res.status(400).json({ error: klartext(e) }); return; }
  try {
    const kind: CsvKind = req.query.art === "tage" ? "tage" : "kampagnen";
    download(res, `bericht-${kind}-${stamp(p.from, p.to)}.csv`, "text/csv; charset=utf-8", toCsv(buildReportData(p), kind));
  } catch (e) { res.status(500).json({ error: klartext(e) }); }
});

reportsRouter.get("/api/reports/export.pdf", async (req, res) => {
  let p;
  try { p = parsePeriod(req.query.from, req.query.to); } catch (e) { res.status(400).json({ error: klartext(e) }); return; }
  try {
    download(res, `bericht-${stamp(p.from, p.to)}.pdf`, "application/pdf", await buildPdf(buildReportData(p)));
  } catch (e) { res.status(500).json({ error: klartext(e) }); }
});

reportsRouter.post("/api/reports/settings", wrap((req) => saveReportSettings({ push: req.body?.push })));
