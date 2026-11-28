import express from "express";
import type { AiKind } from "../types.ts";
import { AI_MODEL, generateVariants, isConfigured } from "./claude.ts";
import { maxChars } from "./prompt.ts";
import * as store from "./store.ts";

export const aiRouter = express.Router();

const wrap =
  (fn: (req: express.Request, res: express.Response) => unknown) =>
  async (req: express.Request, res: express.Response) => {
    try {
      const out = await fn(req, res);
      if (!res.headersSent) res.json(out ?? { ok: true });
    } catch (e) {
      res.status(400).json({ error: (e as Error).message });
    }
  };

function kindOf(v: unknown): AiKind {
  if (!store.isKind(v)) throw new Error(`Unbekannte Art: ${String(v)}`);
  return v;
}

async function generateFor(contactId: number, kind: AiKind, n?: number, autoChoose = false) {
  const profile = store.getProfile();
  const variants = await generateVariants(kind, store.getContact(contactId), store.getContext(contactId), profile, n);
  const limit = maxChars(kind, profile);
  // Zu lange Varianten verwerfen, damit nichts gesendet wird, was LinkedIn abschneidet
  const ok = variants.filter((v) => v.text.length <= limit);
  if (ok.length === 0) throw new Error(`Alle Vorschläge waren länger als ${limit} Zeichen. Bitte erneut versuchen.`);
  const before = new Set(store.listSuggestions(contactId).map((s) => s.id));
  const list = store.addSuggestions(contactId, kind, ok);
  if (autoChoose && !store.getChosen(contactId, kind)) {
    const fresh = list.find((s) => !before.has(s.id) && s.kind === kind);
    if (fresh) store.chooseSuggestion(fresh.id);
  }
  return { dropped: variants.length - ok.length, suggestions: store.listSuggestions(contactId) };
}

// ---- Einstellungen ----
aiRouter.get("/settings", wrap(() => ({ configured: isConfigured(), model: AI_MODEL, profile: store.getProfile() })));
aiRouter.post("/settings", wrap((req) => store.saveProfile(req.body ?? {})));

// ---- Kontakte ----
aiRouter.get("/contacts", wrap(() => store.contactOverview()));
aiRouter.post("/contacts/:id/context", wrap((req) => {
  store.setContext(Number(req.params.id), String(req.body?.notes ?? ""));
}));
aiRouter.get("/contacts/:id/suggestions", wrap((req) => store.listSuggestions(Number(req.params.id))));
aiRouter.get("/contacts/:id/chosen/:kind", wrap((req) =>
  store.getChosen(Number(req.params.id), kindOf(req.params.kind))));

// ---- Erzeugen ----
aiRouter.post("/generate", wrap((req) =>
  generateFor(Number(req.body?.contactId), kindOf(req.body?.kind), req.body?.count)));

// ---- Vorschläge bearbeiten ----
aiRouter.post("/suggestions/:id/choose", wrap((req) => store.chooseSuggestion(Number(req.params.id))));
aiRouter.put("/suggestions/:id", wrap((req) =>
  store.updateSuggestion(Number(req.params.id), String(req.body?.subject ?? ""), String(req.body?.text ?? ""))));
aiRouter.delete("/suggestions/:id", wrap((req) => store.deleteSuggestion(Number(req.params.id))));

// ---- Stapelverarbeitung (läuft im Hintergrund, eine Anfrage nach der anderen) ----
interface BatchJob {
  running: boolean; kind: AiKind | null; total: number; done: number; failed: number;
  errors: string[]; startedAt: string | null; stopRequested: boolean;
}
const job: BatchJob = { running: false, kind: null, total: 0, done: 0, failed: 0, errors: [], startedAt: null, stopRequested: false };

aiRouter.get("/batch", wrap(() => job));
aiRouter.post("/batch/stop", wrap(() => { job.stopRequested = true; }));
aiRouter.post("/batch", wrap((req) => {
  if (job.running) throw new Error("Es läuft bereits eine Stapelverarbeitung");
  if (!isConfigured()) throw new Error("ANTHROPIC_API_KEY fehlt in der Datei .env");
  const kind = kindOf(req.body?.kind);
  const ids: number[] = req.body?.contactIds === "missing" || !req.body?.contactIds
    ? store.contactsWithout(kind)
    : (req.body.contactIds as unknown[]).map(Number);
  const autoChoose = req.body?.autoChoose !== false;
  Object.assign(job, { running: true, kind, total: ids.length, done: 0, failed: 0, errors: [], startedAt: new Date().toISOString(), stopRequested: false });
  void (async () => {
    for (const id of ids) {
      if (job.stopRequested) break;
      try {
        await generateFor(id, kind, undefined, autoChoose);
        job.done++;
      } catch (e) {
        job.failed++;
        job.errors.push(`Kontakt ${id}: ${(e as Error).message}`);
        if (job.errors.length > 50) job.errors.shift();
        if (/API-Schlüssel|Kein Zugriff|nicht gefunden.*Modell|ANTHROPIC_API_KEY/.test((e as Error).message)) break;
      }
    }
    job.running = false;
  })();
  return { started: ids.length };
}));
