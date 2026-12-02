import express from "express";
import type { AiKind } from "../types.ts";
import { AI_MODEL, AiFatalError, AiRateLimitError, generateVariants, isConfigured } from "./claude.ts";
import { maxChars } from "./prompt.ts";
import * as store from "./store.ts";
import { sleep } from "../util.ts";
import { klartext } from "../texte.ts";

export const aiRouter = express.Router();

const wrap =
  (fn: (req: express.Request, res: express.Response) => unknown) =>
  async (req: express.Request, res: express.Response) => {
    try {
      const out = await fn(req, res);
      if (!res.headersSent) res.json(out ?? { ok: true });
    } catch (e) {
      res.status(400).json({ error: klartext(e) });
    }
  };

function kindOf(v: unknown): AiKind {
  if (!store.isKind(v)) throw new Error("Diese Art von Text gibt es nicht. Bitte wähle eine aus der Liste.");
  return v;
}

async function generateFor(contactId: number, kind: AiKind, n?: number, autoChoose = false) {
  const profile = store.getProfile();
  const variants = await generateVariants(kind, store.getContact(contactId), store.getContext(contactId), profile, n);
  const limit = maxChars(kind, profile);
  // Zu lange Varianten verwerfen, damit nichts gesendet wird, was LinkedIn abschneidet
  const ok = variants.filter((v) => v.text.length <= limit);
  if (ok.length === 0) throw new Error(`Alle Vorschläge waren zu lang (mehr als ${limit} Zeichen). Bitte versuche es noch einmal.`);
  const ids = store.addSuggestions(contactId, kind, ok);
  if (autoChoose && !store.getChosen(contactId, kind)) store.chooseSuggestion(ids[0]);
  return { dropped: variants.length - ok.length, suggestions: store.listSuggestions(contactId) };
}

// ---- Einstellungen ----
aiRouter.get("/settings", wrap(() => ({ configured: isConfigured(), model: AI_MODEL, profile: store.getProfile() })));
aiRouter.post("/settings", wrap((req) => store.saveProfile(req.body ?? {})));

// ---- Kontakte ----
aiRouter.get("/contacts", wrap(() => store.contactOverview()));
aiRouter.post("/contacts/:id/context", wrap((req) => {
  if (typeof req.body?.notes !== "string") throw new Error("Bitte schreibe ein paar Stichworte zum Kontakt, damit die KI etwas hat, worauf sie aufbauen kann.");
  store.setContext(Number(req.params.id), req.body.notes);
}));
aiRouter.get("/contacts/:id/suggestions", wrap((req) => store.listSuggestions(Number(req.params.id))));
aiRouter.get("/contacts/:id/chosen/:kind", wrap((req, res) => {
  // ausdrücklich null senden, wenn nichts ausgewählt ist
  res.json({ chosen: store.getChosen(Number(req.params.id), kindOf(req.params.kind)) });
}));

// ---- Erzeugen ----
aiRouter.post("/generate", wrap((req) =>
  generateFor(Number(req.body?.contactId), kindOf(req.body?.kind), req.body?.count)));

// ---- Vorschläge bearbeiten ----
function checkLength(kind: AiKind, text: string) {
  const limit = maxChars(kind, store.getProfile());
  if (text.trim().length === 0) throw new Error("Der Text ist leer. Bitte schreibe zuerst etwas.");
  if (text.length > limit) throw new Error(`Der Text ist zu lang (${text.length} Zeichen). Bitte kürze ihn auf höchstens ${limit} Zeichen.`);
}

aiRouter.post("/suggestions/:id/choose", wrap((req) => {
  const s = store.getSuggestion(Number(req.params.id));
  checkLength(s.kind, s.text);
  store.chooseSuggestion(s.id);
}));
aiRouter.put("/suggestions/:id", wrap((req) => {
  const s = store.getSuggestion(Number(req.params.id));
  const text = String(req.body?.text ?? "");
  if (s.chosen) checkLength(s.kind, text);
  store.updateSuggestion(s.id, String(req.body?.subject ?? ""), text);
}));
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
  if (job.running) throw new Error("Die KI arbeitet schon an einer Liste. Bitte warte, bis sie fertig ist.");
  if (!isConfigured()) throw new Error("Für den KI-Assistenten fehlt der Schlüssel. Bitte trage ihn unter Einstellungen → Zugänge ein.");
  const kind = kindOf(req.body?.kind);
  const ids: number[] = req.body?.contactIds === "missing" || !req.body?.contactIds
    ? store.contactsWithout(kind)
    : (req.body.contactIds as unknown[]).map(Number);
  const autoChoose = req.body?.autoChoose !== false;
  Object.assign(job, { running: true, kind, total: ids.length, done: 0, failed: 0, errors: [], startedAt: new Date().toISOString(), stopRequested: false });
  void (async () => {
    const fail = (id: number, e: unknown) => {
      job.failed++;
      job.errors.push(`Kontakt ${id}: ${(e as Error).message}`);
      if (job.errors.length > 50) job.errors.shift();
    };
    outer: for (const id of ids) {
      // Bei Ratenlimit bis zu dreimal mit wachsender Pause erneut versuchen, dann abbrechen
      for (let attempt = 0; ; attempt++) {
        if (job.stopRequested) break outer;
        try {
          await generateFor(id, kind, undefined, autoChoose);
          job.done++;
          break;
        } catch (e) {
          if (e instanceof AiRateLimitError && attempt < 3) {
            await sleep(30_000 * (attempt + 1));
            continue;
          }
          fail(id, e);
          if (e instanceof AiFatalError || e instanceof AiRateLimitError) break outer;
          break;
        }
      }
    }
    job.running = false;
  })();
  return { started: ids.length };
}));
