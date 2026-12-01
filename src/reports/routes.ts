import express from "express";
import { addDays, buildWeek, compare, dayKey, mondayOf, quotas, reportSettings, saveReportSettings, storedWeek, storedWeeks, validDay, metrics } from "./report.ts";

/** Berichte (lesend, außer dem Schalter für die Meldung aufs Handy). Schutz übernimmt localOnly. */
export const reportsRouter = express.Router();

const wrap =
  (fn: (req: express.Request) => unknown) =>
  (req: express.Request, res: express.Response) => {
    try { res.json(fn(req) ?? { ok: true }); }
    catch (e) { res.status(400).json({ error: (e as Error).message }); }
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
  if (!validDay(start)) throw new Error("Ungültiges Datum");
  if (mondayOf(new Date(`${start}T12:00:00`)) !== start) throw new Error("Die Woche beginnt am Montag");
  const cur = mondayOf();
  if (start > cur) throw new Error("Diese Woche liegt in der Zukunft");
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

reportsRouter.post("/api/reports/settings", wrap((req) => saveReportSettings({ push: req.body?.push })));
