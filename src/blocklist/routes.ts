/** API für die Sperrliste (public/blocklist.html). */
import express from "express";
import { db } from "../db.ts";
import { parseCsv } from "../csv.ts";
import { KINDS, addRule, guessKind, matcher, releaseUnblocked, rules, stopBlocked, type Kind } from "./store.ts";
import { klartext } from "../texte.ts";

export const blocklistRouter = express.Router();

const wrap =
  (fn: (req: express.Request) => unknown) =>
  async (req: express.Request, res: express.Response) => {
    try {
      res.json((await fn(req)) ?? { ok: true });
    } catch (e) {
      res.status(400).json({ error: klartext(e) });
    }
  };

const KIND_WORDS: Record<string, Kind> = {
  person: "person", personen: "person", email: "person", "e-mail": "person", mail: "person", name: "person", linkedin: "person", linkedin_url: "person", profil: "person",
  company: "company", firma: "company", firmen: "company", unternehmen: "company",
  domain: "domain", domains: "domain", website: "domain",
  keyword: "keyword", stichwort: "keyword", stichwörter: "keyword", schlüsselwort: "keyword",
};
const norm = (s: string) => s.trim().toLowerCase();

/** Liest eine Liste: mit Spalten "typ" und "wert", mit Spalten je Art (email, firma, domain …) oder als einfache Liste. */
export function readEntries(text: string, forced?: Kind): { kind: Kind; raw: string }[] {
  const out: { kind: Kind; raw: string }[] = [];
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return out;
  const head = lines[0]!.split(/[;\t,]/).map(norm);
  const typeCol = head.findIndex((h) => ["typ", "type", "art", "kind"].includes(h));
  const valueCol = head.findIndex((h) => ["wert", "value", "eintrag"].includes(h));
  const known = head.map((h) => KIND_WORDS[h]);
  if (typeCol >= 0 && valueCol >= 0) {
    for (const r of parseCsv(text)) {
      const k = KIND_WORDS[norm(Object.values(r)[typeCol] ?? "")];
      const raw = Object.values(r)[valueCol] ?? "";
      if (raw) out.push({ kind: k ?? forced ?? guessKind(raw), raw });
    }
  } else if (known.some(Boolean)) {
    for (const r of parseCsv(text)) {
      Object.values(r).forEach((raw, i) => { if (raw && known[i]) out.push({ kind: known[i]!, raw }); });
    }
  } else {
    // einfache Liste, ein Eintrag je Zeile (die erste Zeile zählt mit)
    for (const l of lines) {
      const raw = l.replace(/^"|"$/g, "").trim();
      // E-Mail, LinkedIn-Link und Domain erkennt man selbst; alles andere gehört zur gewählten Art
      if (raw) { const g = guessKind(raw); out.push({ kind: g === "company" && forced ? forced : g, raw }); }
    }
  }
  return out;
}

function apply(entries: { kind: Kind; raw: string }[]) {
  const res = { added: 0, exists: 0, invalid: 0, blocked: 0, stopped: 0 };
  db.exec("BEGIN");
  try {
    for (const e of entries) {
      const r = addRule(e.kind, e.raw);
      if (r === "added") res.added++; else if (r === "exists") res.exists++; else res.invalid++;
    }
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
  const s = stopBlocked();
  res.blocked = s.blocked;
  res.stopped = s.stopped;
  return res;
}

blocklistRouter.get("/api/blocklist", wrap(() => {
  const list = rules();
  const m = matcher();
  const contacts = db.prepare("SELECT first_name, last_name, company, position, headline, tags, email, linkedin_url, do_not_contact FROM contacts").all() as Parameters<typeof m>[0][];
  const dnc = contacts.filter((c) => c.do_not_contact).length;
  return {
    items: list,
    contactsBlocked: contacts.filter((c) => m(c)).length,
    individuallyBlocked: dnc,
    unsubscribed: Number((db.prepare("SELECT COUNT(*) AS n FROM unsubscribes").get() as { n: number }).n),
  };
}));

/** Einträge hinzufügen: "values" (ein Eintrag je Zeile oder Komma) zu einer Art. */
blocklistRouter.post("/api/blocklist", wrap((req) => {
  const kind = String(req.body?.kind ?? "") as Kind;
  if (!KINDS.includes(kind)) throw new Error("Diese Art von Sperre gibt es nicht. Bitte wähle eine aus der Liste.");
  const raws = String(req.body?.values ?? "").split(/\r?\n|;/).map((s) => s.trim()).filter(Boolean);
  if (!raws.length) throw new Error("Bitte trage zuerst etwas ein.");
  if (raws.length > 5000) throw new Error("Das sind zu viele Einträge auf einmal. Bitte füge höchstens 5000 pro Durchgang ein.");
  return apply(raws.map((raw) => ({ kind, raw })));
}));

/** CSV-Import mit Zählung: neu, schon vorhanden, ungültig. */
blocklistRouter.post("/api/blocklist/import", wrap((req) => {
  const text = typeof req.body === "string" ? req.body : String(req.body?.csv ?? "");
  const k = String(req.query?.kind ?? "") as Kind;
  const entries = readEntries(text, KINDS.includes(k) ? k : undefined);
  if (!entries.length) throw new Error("In der Datei steht nichts, was sich lesen lässt. Bitte wähle eine Textdatei oder CSV-Datei mit einem Eintrag pro Zeile.");
  if (entries.length > 20000) throw new Error("Das sind zu viele Einträge auf einmal. Bitte teile die Datei auf, es gehen höchstens 20.000 pro Durchgang.");
  return apply(entries);
}));

blocklistRouter.delete("/api/blocklist/:id", wrap((req) => {
  db.prepare("DELETE FROM blocklist WHERE id = ?").run(Number(req.params.id));
  return { released: releaseUnblocked() };
}));
