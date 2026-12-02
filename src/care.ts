/**
 * Automatische Kontaktpflege (je LinkedIn-Konto schaltbar):
 *  - Profildaten nach Annahme einer Einladung holen (siehe inbox/profile.ts, dort gelten die Abruf-Limits)
 *  - Status automatisch setzen: Antwort → „Geantwortet“, Termin → „Interessiert“ (nur wo noch nichts oder weniger steht)
 *  - Veraltete Kontakte markieren (lange ohne Antwort und Aktivität, oder Profil nicht mehr erreichbar). Es wird nur markiert, nie gelöscht.
 *  - Dubletten-Hinweise mit Zusammenführen auf Knopfdruck
 * Gesperrte Kontakte (Nicht kontaktieren und Sperrlisten für Person, Firma, Domain, Stichwort) werden nie besucht oder markiert.
 */
import express from "express";
import { db, getAccountSetting, setAccountSetting } from "./db.ts";
import { audit } from "./audit.ts";
import { currentAccountId, withAccount } from "./scope.ts";
import { mergeContacts } from "./merge.ts";
import { DUE_SQL } from "./privacy.ts";
import { matcher } from "./blocklist/store.ts";

export interface CareConfig {
  /** Profildaten (Position, Firma, Ort) holen, sobald eine Einladung angenommen wurde. */
  enrich: boolean;
  /** Wer geantwortet hat und noch keinen Status hat, bekommt „Geantwortet“. */
  statusReplied: boolean;
  /** Wer einen Termin hat, bekommt „Interessiert“ (ersetzt nur „Geantwortet“, nie einen anderen Status). */
  statusAppointment: boolean;
  /** Kontakte ohne Reaktion nach `staleMonths` Monaten als veraltet markieren. */
  markStale: boolean;
  staleMonths: number;
}

export const STALE_OPTIONS = [6, 12, 18, 24];
export const DEFAULT_CARE: CareConfig = { enrich: true, statusReplied: true, statusAppointment: true, markStale: false, staleMonths: 12 };

export function sanitizeCare(raw: Partial<CareConfig> | null | undefined): CareConfig {
  const r = raw ?? {};
  const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
  const m = Number(r.staleMonths);
  return {
    enrich: bool(r.enrich, DEFAULT_CARE.enrich),
    statusReplied: bool(r.statusReplied, DEFAULT_CARE.statusReplied),
    statusAppointment: bool(r.statusAppointment, DEFAULT_CARE.statusAppointment),
    markStale: bool(r.markStale, DEFAULT_CARE.markStale),
    staleMonths: STALE_OPTIONS.includes(m) ? m : DEFAULT_CARE.staleMonths,
  };
}
export const getCare = (): CareConfig => sanitizeCare(getAccountSetting<Partial<CareConfig>>("care", {}));

/** Protokolleintrag ohne Namen: nur Konto, Nummern und Zählungen. */
export function careLog(text: string): void {
  audit("Automatik", "care", `Konto ${currentAccountId()}: ${text}`);
}
const ids = (rows: { id: number }[]) => rows.slice(0, 6).map((r) => r.id).join(", ") + (rows.length > 6 ? " …" : "");

export interface CareResult { replied: number; appointment: number; stale: number; staleCleared: number }

/** Wendet die eingeschalteten Regeln auf das aktuelle Konto an. */
export function applyRules(): CareResult {
  const cfg = getCare(), acc = currentAccountId();
  const out: CareResult = { replied: 0, appointment: 0, stale: 0, staleCleared: 0 };
  const blocked = matcher(); // Sperrlisten gelten auch hier: gesperrte Kontakte bekommen keinen automatischen Status
  const setStatus = (from: string[], to: string, extra: string, args: (string | number)[]): { id: number }[] => {
    const cand = db.prepare(`SELECT * FROM contacts WHERE account_id = ? AND status IN (${from.map(() => "?").join(",")}) AND do_not_contact = 0 ${extra}`)
      .all(acc, ...from, ...args) as unknown as ({ id: number } & Parameters<typeof blocked>[0])[];
    const rows = cand.filter((c) => !blocked(c));
    for (const r of rows) db.prepare("UPDATE contacts SET status = ? WHERE id = ?").run(to, r.id);
    return rows;
  };
  if (cfg.statusReplied) {
    const rows = setStatus([""], "replied", "AND replied_at != ''", []);
    out.replied = rows.length;
    if (rows.length) careLog(`${rows.length} ${rows.length === 1 ? "Kontakt" : "Kontakte"} nach Antwort auf „Geantwortet“ gesetzt (Nr. ${ids(rows)})`);
  }
  if (cfg.statusAppointment) {
    const rows = setStatus(["", "replied"], "interested",
      "AND id IN (SELECT contact_id FROM appointments WHERE contact_id IS NOT NULL AND account_id = ? AND status IN ('confirmed', 'done'))", [acc]);
    out.appointment = rows.length;
    if (rows.length) careLog(`${rows.length} ${rows.length === 1 ? "Kontakt" : "Kontakte"} nach Termin auf „Interessiert“ gesetzt (Nr. ${ids(rows)})`);
  }
  if (cfg.markStale) {
    const due = new Set((db.prepare(`SELECT c.* ${DUE_SQL} AND c.account_id = ?`).all(`-${cfg.staleMonths} months`, acc) as unknown as ({ id: number } & Parameters<typeof blocked>[0])[])
      .filter((c) => !blocked(c)).map((c) => c.id)); // gesperrte Kontakte werden nie angefasst
    const flagged = db.prepare("SELECT id, stale_why FROM contacts WHERE account_id = ? AND stale_at != ''").all(acc) as { id: number; stale_why: string }[];
    const have = new Set(flagged.map((f) => f.id));
    const add = [...due].filter((id) => !have.has(id)).map((id) => ({ id }));
    for (const r of add) db.prepare("UPDATE contacts SET stale_at = datetime('now'), stale_why = 'inaktiv' WHERE id = ?").run(r.id);
    // Wer sich inzwischen gemeldet hat, ist nicht mehr veraltet (ein nicht mehr erreichbares Profil bleibt markiert)
    const clear = flagged.filter((f) => f.stale_why === "inaktiv" && !due.has(f.id));
    for (const r of clear) db.prepare("UPDATE contacts SET stale_at = '', stale_why = '' WHERE id = ?").run(r.id);
    out.stale = add.length; out.staleCleared = clear.length;
    if (add.length) careLog(`${add.length} ${add.length === 1 ? "Kontakt" : "Kontakte"} als veraltet markiert, seit ${cfg.staleMonths} Monaten ohne Reaktion (Nr. ${ids(add)})`);
    if (clear.length) careLog(`${clear.length} ${clear.length === 1 ? "Markierung" : "Markierungen"} „veraltet“ entfernt, wieder aktiv (Nr. ${ids(clear)})`);
  }
  else {
    // Regel aus: automatische Markierungen verschwinden wieder (Markierung „Profil nicht erreichbar“ bleibt)
    out.staleCleared = db.prepare("UPDATE contacts SET stale_at = '', stale_why = '' WHERE account_id = ? AND stale_why = 'inaktiv'").run(acc).changes as number;
  }
  return out;
}

/** Profil bei LinkedIn nicht mehr vorhanden: Kontakt als veraltet markieren (nur wenn die Regel an ist). */
export function markProfileGone(contactId: number): void {
  if (!getCare().markStale) return;
  // erst beim zweiten erfolglosen Abruf, ein einzelner Fehlversuch zählt nicht
  if (Number((db.prepare("SELECT enrich_tries AS n FROM contacts WHERE id = ?").get(contactId) as { n: number } | undefined)?.n ?? 0) < 2) return;
  const r = db.prepare("UPDATE contacts SET stale_at = datetime('now'), stale_why = 'profil' WHERE id = ? AND account_id = ? AND stale_at = ''").run(contactId, currentAccountId());
  if (r.changes) careLog(`Kontakt ${contactId} als veraltet markiert, Profil bei LinkedIn nicht mehr gefunden`);
}

// ---- Dubletten ----
interface Row {
  id: number; first_name: string; last_name: string; company: string; position: string; email: string | null; linkedin_url: string | null;
  connection: string; status: string; source: string; do_not_contact: number; convs: number; created_at: string;
}
export interface DupSide { id: number; name: string; company: string; position: string; email: string; linkedin: string; convs: number; connection: string }
export interface DupPair { key: string; reason: string; keep: number; a: DupSide; b: DupSide }

const nameKey = (r: Row) => `${r.first_name} ${r.last_name}`.replace(/\s+/g, " ").trim().toLowerCase();
const companyKey = (s: string) => s.toLowerCase().replace(/\b(gmbh|ug|ag|kg|e\.?k\.?|co|mbh|inc|ltd)\b/g, "").replace(/[^\p{L}\p{N}]+/gu, "");
const slug = (u: string | null) => u?.match(/\/in\/([^/?#]+)/i)?.[1].toLowerCase() ?? "";
const pairKey = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);
/** Je mehr man über den Kontakt weiß, desto eher bleibt er stehen. */
const richness = (r: Row) => (r.convs ? 3 : 0) + (r.connection === "connected" ? 2 : 0) + (r.source === "waalaxy" ? 1 : 0) + (r.linkedin_url && !/\/in\/acoa/i.test(r.linkedin_url) ? 1 : 0) + (r.email ? 1 : 0) + (r.company ? 1 : 0);

const ignored = () => new Set(getAccountSetting<string[]>("careIgnored", []));

export function findDuplicates(limit = 100): DupPair[] {
  const rows = db.prepare(
    `SELECT k.id, k.first_name, k.last_name, k.company, k.position, k.email, k.linkedin_url, k.connection, k.status, k.source, k.do_not_contact, k.created_at,
            (SELECT COUNT(*) FROM inbox_conversations c WHERE c.contact_id = k.id) AS convs
     FROM contacts k WHERE k.account_id = ? ORDER BY k.id`).all(currentAccountId()) as unknown as Row[];
  const skip = ignored();
  const found = new Map<string, { a: Row; b: Row; reason: string; rank: number }>();
  const add = (a: Row, b: Row, reason: string, rank: number) => {
    const k = pairKey(a.id, b.id);
    if (skip.has(k)) return;
    const had = found.get(k);
    if (!had || had.rank < rank) found.set(k, { a, b, reason, rank });
  };
  const group = (keyOf: (r: Row) => string) => {
    const m = new Map<string, Row[]>();
    for (const r of rows) { const k = keyOf(r); if (k) m.set(k, [...(m.get(k) ?? []), r]); }
    return [...m.values()].filter((g) => g.length > 1 && g.length <= 8);
  };
  for (const g of group((r) => (r.email ?? "").trim().toLowerCase()))
    for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) add(g[i], g[j], "Gleiche E-Mail-Adresse", 4);
  for (const g of group((r) => slug(r.linkedin_url)))
    for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) add(g[i], g[j], "Gleiches LinkedIn-Profil", 4);
  for (const g of group(nameKey))
    for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
      const ca = companyKey(g[i].company), cb = companyKey(g[j].company);
      if (ca && cb) { if (ca === cb) add(g[i], g[j], "Gleicher Name und gleiche Firma", 3); }
      else add(g[i], g[j], "Gleicher Name", 1);
    }
  const side = (r: Row): DupSide => ({
    id: r.id, name: nameKey(r) ? `${r.first_name} ${r.last_name}`.trim() : "(ohne Namen)", company: r.company, position: r.position,
    email: r.email ?? "", linkedin: r.linkedin_url ?? "", convs: r.convs, connection: r.connection,
  });
  return [...found.entries()]
    .sort((x, y) => y[1].rank - x[1].rank || x[1].a.id - y[1].a.id)
    .slice(0, limit)
    .map(([key, p]) => ({ key, reason: p.reason, keep: richness(p.b) > richness(p.a) ? p.b.id : p.a.id, a: side(p.a), b: side(p.b) }));
}

function ownContact(id: unknown): boolean {
  return Number.isInteger(id) && db.prepare("SELECT 1 FROM contacts WHERE id = ? AND account_id = ?").get(id as number, currentAccountId()) !== undefined;
}

// ---- Zeitplan: stündlich für alle aktiven Konten ----
export function startCare(): void {
  const tick = () => {
    const accounts = (db.prepare("SELECT id FROM accounts WHERE active = 1 ORDER BY id").all() as { id: number }[]).map((a) => a.id);
    for (const id of accounts) {
      try { withAccount(id, () => applyRules()); } catch (e) { console.error(`[Kontaktpflege] Konto ${id}:`, (e as Error).message); }
    }
  };
  setTimeout(tick, 4 * 60_000).unref();
  setInterval(tick, 3600_000).unref();
}

// ---- Routen ----
export const careRouter = express.Router();

careRouter.get("/api/care", (_req, res) => {
  const acc = currentAccountId();
  const count = (sql: string, ...a: (string | number)[]) => Number((db.prepare(sql).get(...a) as { n: number }).n);
  res.json({
    config: getCare(),
    staleOptions: STALE_OPTIONS,
    duplicates: findDuplicates().length,
    stale: count("SELECT COUNT(*) AS n FROM contacts WHERE account_id = ? AND stale_at != ''", acc),
    log: db.prepare("SELECT at, who, text FROM audit_log WHERE kind = 'care' AND text LIKE ? ORDER BY id DESC LIMIT 30").all(`Konto ${acc}: %`),
  });
});

careRouter.post("/api/care", (req, res) => {
  const b = (req.body ?? {}) as Partial<CareConfig>;
  const before = getCare();
  const next = sanitizeCare({ ...before, ...Object.fromEntries(Object.entries(b).filter(([k]) => k in DEFAULT_CARE)) });
  setAccountSetting("care", next);
  const LABEL: Record<string, string> = { enrich: "Profildaten nach Annahme holen", statusReplied: "Status nach Antwort", statusAppointment: "Status nach Termin", markStale: "Veraltete Kontakte markieren" };
  for (const k of Object.keys(LABEL) as (keyof typeof LABEL)[]) {
    const key = k as keyof CareConfig;
    if (next[key] !== before[key]) audit(String(res.locals.who?.name ?? "Inhaber"), "care", `Konto ${currentAccountId()}: Regel „${LABEL[k]}“ ${next[key] ? "eingeschaltet" : "ausgeschaltet"}`);
  }
  if (next.staleMonths !== before.staleMonths) audit(String(res.locals.who?.name ?? "Inhaber"), "care", `Konto ${currentAccountId()}: Veraltet nach ${next.staleMonths} Monaten`);
  res.json({ config: next });
});

careRouter.post("/api/care/run", (_req, res) => res.json(applyRules()));

careRouter.get("/api/contacts/duplicates", (_req, res) => res.json({ pairs: findDuplicates() }));

careRouter.post("/api/contacts/duplicates/merge", (req, res) => {
  const { keep, drop } = (req.body ?? {}) as { keep?: unknown; drop?: unknown };
  if (!ownContact(keep) || !ownContact(drop) || keep === drop) return res.status(400).json({ error: "Diese Kontakte gibt es nicht." });
  if (!mergeContacts(keep as number, drop as number)) return res.status(400).json({ error: "Zusammenführen nicht möglich." });
  audit(String(res.locals.who?.name ?? "Inhaber"), "care", `Konto ${currentAccountId()}: Kontakt ${drop} in Kontakt ${keep} zusammengeführt`);
  res.json({ ok: true });
});

careRouter.post("/api/contacts/duplicates/ignore", (req, res) => {
  const { a, b } = (req.body ?? {}) as { a?: unknown; b?: unknown };
  if (!ownContact(a) || !ownContact(b) || a === b) return res.status(400).json({ error: "Diese Kontakte gibt es nicht." });
  const list = [...ignored(), pairKey(a as number, b as number)].slice(-2000);
  setAccountSetting("careIgnored", [...new Set(list)]);
  res.json({ ok: true });
});
