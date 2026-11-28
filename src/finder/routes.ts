import express from "express";
import { db } from "../db.ts";
import type { Contact } from "../types.ts";
import {
  bulkStatus, cancelBulk, contactsMissingEmail, currentProvider, findAndStore, lastResults, startBulk,
} from "./finder.ts";

export const finderRouter = express.Router();

// Schutz gegen fremde Webseiten übernimmt localOnly aus src/security.ts (in server.ts vor diesem Router).

const wrap =
  (fn: (req: express.Request) => unknown) =>
  async (req: express.Request, res: express.Response) => {
    try { res.json((await fn(req)) ?? { ok: true }); }
    catch (e) { res.status(400).json({ error: (e as Error).message }); }
  };

finderRouter.get("/api/finder/status", wrap(() => ({
  provider: currentProvider()?.name ?? null,
  job: bulkStatus(),
  missing: contactsMissingEmail(true).length,
  missingUnsearched: contactsMissingEmail(false).length,
})));

finderRouter.get("/api/finder/results", wrap(() => lastResults()));

finderRouter.get("/api/finder/contacts", wrap(() => db.prepare(
  `SELECT c.*, (SELECT f.status FROM finder_results f WHERE f.contact_id = c.id ORDER BY f.id DESC LIMIT 1) AS last_status
   FROM contacts c WHERE c.email IS NULL OR c.email = '' ORDER BY c.id DESC LIMIT 2000`).all()));

/** Einen einzelnen Kontakt sofort suchen. */
finderRouter.post("/api/finder/contacts/:id", wrap(async (req) => {
  const c = db.prepare("SELECT * FROM contacts WHERE id = ?").get(Number(req.params.id)) as unknown as Contact | undefined;
  if (!c) throw new Error("Kontakt nicht gefunden");
  return findAndStore(c);
}));

/** Massen-Suche: body { contactIds: number[] | "missing", retry?: boolean, max?: number } */
finderRouter.post("/api/finder/bulk", wrap((req) => {
  const { contactIds, retry = false, max } = req.body ?? {};
  let maxN: number | undefined;
  if (max !== undefined && max !== null && max !== "") {
    maxN = Number(max);
    if (!Number.isInteger(maxN) || maxN < 1) throw new Error("„höchstens“ muss eine ganze Zahl ab 1 sein");
  }
  let contacts: Contact[];
  if (contactIds === "missing") contacts = contactsMissingEmail(!!retry);
  else {
    const ids = Array.isArray(contactIds) ? contactIds.map(Number).filter(Number.isInteger) : [];
    if (!ids.length) throw new Error("Keine Kontakte ausgewählt");
    contacts = db.prepare(`SELECT * FROM contacts WHERE id IN (${ids.map(() => "?").join(",")})`)
      .all(...ids) as unknown as Contact[];
  }
  return startBulk(contacts, { max: maxN });
}));

finderRouter.post("/api/finder/bulk/cancel", wrap(() => cancelBulk()));
