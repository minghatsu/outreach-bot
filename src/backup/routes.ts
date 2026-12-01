import { Router } from "express";
import { backupStatus, prepareRestore, runBackup, saveBackupSettings, type TargetId } from "./backup.ts";

export function backupRouter(restart: () => void): Router {
  const r = Router();
  const wrap = (fn: (req: import("express").Request) => unknown | Promise<unknown>) =>
    async (req: import("express").Request, res: import("express").Response) => {
      // Sicherung und Wiederherstellung nur am PC, nicht über den Handy-Zugang
      if (res.locals.remote) return res.status(404).json({ error: "Nicht gefunden" });
      try { res.json(await fn(req)); } catch (e) { res.status(400).json({ error: (e as Error).message }); }
    };
  r.get("/status", wrap(() => backupStatus()));
  r.post("/run", wrap(async () => ({ ...(await runBackup()), ...backupStatus() })));
  r.post("/settings", wrap((req) => { saveBackupSettings(req.body ?? {}); return backupStatus(); }));
  r.post("/restore", wrap(async (req) => {
    await prepareRestore(req.body?.target as TargetId, String(req.body?.name ?? ""));
    // Antwort rausschicken, dann neu starten (das Windows-Programm startet den Bot automatisch wieder)
    setTimeout(restart, 300);
    return { ok: true };
  }));
  return r;
}
