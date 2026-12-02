import { Router } from "express";
import { backupStatus, prepareRestore, recoveryKey, runBackup, saveBackupSettings, type TargetId } from "./backup.ts";
import { klartext } from "../texte.ts";

export function backupRouter(restart: () => void): Router {
  const r = Router();
  const wrap = (fn: (req: import("express").Request) => unknown | Promise<unknown>) =>
    async (req: import("express").Request, res: import("express").Response) => {
      // Sicherung und Wiederherstellung nur am PC, nicht über den Handy-Zugang
      if (res.locals.remote) return res.status(404).json({ error: "Das gibt es nicht mehr. Bitte lade die Seite neu." });
      try { res.json(await fn(req)); } catch (e) { res.status(400).json({ error: klartext(e) }); }
    };
  r.get("/status", wrap(() => backupStatus()));
  r.get("/schluessel", (_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
  r.get("/schluessel", wrap(() => ({ key: recoveryKey() })));
  r.post("/run", wrap(async () => ({ ...(await runBackup()), ...backupStatus() })));
  r.post("/settings", wrap((req) => { saveBackupSettings(req.body ?? {}); return backupStatus(); }));
  r.post("/restore", wrap(async (req) => {
    await prepareRestore(req.body?.target as TargetId, String(req.body?.name ?? ""), typeof req.body?.schluessel === "string" ? req.body.schluessel : undefined, req.body?.ohneZugang === true);
    // Antwort rausschicken, dann neu starten (das Windows-Programm startet den Bot automatisch wieder)
    setTimeout(restart, 300);
    return { ok: true };
  }));
  return r;
}
