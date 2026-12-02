import { db } from "./db.ts";
import { matcher } from "./blocklist/store.ts";

/**
 * Dubletten zusammenführen: Ein Kontakt aus dem Posteingang (ohne Quelle) und ein Waalaxy-Kontakt mit demselben Namen
 * sind meist dieselbe Person, nur mit anderer Profiladresse (interne Kennung statt Profilname).
 * Zusammengeführt wird nur, wenn der Name genau einen Waalaxy-Kontakt trifft und Firma/Bild nicht widersprechen.
 * Der Waalaxy-Kontakt bleibt (er kennt die Vorgeschichte), Unterhaltungen, Termine, Kampagnen und Protokoll ziehen um.
 */
type C = {
  id: number; first_name: string; last_name: string; company: string; email: string | null; phone: string; birthday: string;
  custom_json: string; tags: string; avatar_url: string; linkedin_url: string | null; do_not_contact: number; account_id: number;
};
const key = (c: { first_name: string; last_name: string }) => `${c.first_name} ${c.last_name}`.replace(/\s+/g, " ").trim().toLowerCase();
const accKey = (c: C) => `${c.account_id}|${key(c)}`; // Konten (Team) bleiben getrennt: nie über Kontogrenzen zusammenführen
const norm = (s: string) => s.toLowerCase().replace(/\b(gmbh|ug|ag|kg|e\.?k\.?|co|mbh|inc|ltd|studio|studios|agentur)\b/g, "").replace(/[^\p{L}\p{N}]+/gu, "");

const RELINK = [
  "UPDATE inbox_conversations SET contact_id = @w WHERE contact_id = @o",
  "UPDATE appointments SET contact_id = @w WHERE contact_id = @o",
  "UPDATE actions SET contact_id = @w WHERE contact_id = @o",
  "UPDATE finder_results SET contact_id = @w WHERE contact_id = @o",
  "UPDATE ai_suggestions SET contact_id = @w WHERE contact_id = @o",
  "UPDATE OR IGNORE ai_contact_context SET contact_id = @w WHERE contact_id = @o",
  "UPDATE contact_notes SET contact_id = @w, account_id = (SELECT account_id FROM contacts WHERE id = @w) WHERE contact_id = @o",
  "UPDATE OR IGNORE enrollments SET contact_id = @w WHERE contact_id = @o",
];

/** Führt `o` in `w` zusammen: alles Verknüpfte zieht um, leere Felder von `w` werden aus `o` gefüllt, `o` wird gelöscht. */
export function mergeContacts(wId: number, oId: number, crossAccount = false): boolean {
  const get = db.prepare("SELECT * FROM contacts WHERE id = ?");
  const w = get.get(wId) as unknown as C | undefined, o = get.get(oId) as unknown as C | undefined;
  if (!w || !o || w.id === o.id || (!crossAccount && w.account_id !== o.account_id)) return false;
  const blocker = matcher();
  const wasBlocked = !!(blocker(w) || blocker(o));
  db.exec("BEGIN");
  try {
    // Gleiche Kampagne bei beiden: der strengere Stand gewinnt (Abmeldung/Antwort/Sperre darf nicht verloren gehen, sonst gäbe es wieder Nachrichten)
    const conflicts = db.prepare(
      `SELECT ew.id AS wid, eo.state AS ostate, eo.last_error AS oerr FROM enrollments eo JOIN enrollments ew ON ew.campaign_id = eo.campaign_id AND ew.contact_id = ?
       WHERE eo.contact_id = ?`).all(w.id, o.id) as { wid: number; ostate: string; oerr: string | null }[];
    for (const k of conflicts) if (["unsubscribed", "replied", "skipped"].includes(k.ostate))
      db.prepare("UPDATE enrollments SET state = ?, last_error = ? WHERE id = ? AND state = 'active'").run(k.ostate, k.oerr, k.wid);
    for (const sql of RELINK) { try { db.prepare(sql).run({ "@w": w.id, "@o": o.id } as never); } catch (e) { if (!/no such table/.test((e as Error).message)) throw e; } }
    // Unterhaltungen zeigen künftig auf die Profiladresse des Behaltenen
    if (w.linkedin_url && o.linkedin_url) db.prepare("UPDATE inbox_conversations SET counterpart_address = ? WHERE contact_id = ? AND counterpart_address = ?").run(w.linkedin_url, w.id, o.linkedin_url);
    const tags = [...new Set([...w.tags.split(","), ...o.tags.split(",")].map((t) => t.trim()).filter(Boolean))].join(", ");
    db.prepare("DELETE FROM contacts WHERE id = ?").run(o.id); // vor dem Übertrag, damit die E-Mail frei wird
    const fill = (col: string, p: string) => `${col} = CASE WHEN ${col} = '' THEN ${p} ELSE ${col} END`;
    const x = o as unknown as Record<string, string | null>;
    db.prepare(
      `UPDATE contacts SET email = COALESCE(NULLIF(email, ''), @email), linkedin_url = COALESCE(linkedin_url, @linkedin_url),
         custom_json = CASE WHEN custom_json IN ('', '[]') THEN @custom_json ELSE custom_json END, tags = @tags,
         do_not_contact = MAX(do_not_contact, @do_not_contact),
         ${["phone", "birthday", "company", "status", "position", "headline", "region", "avatar_url", "connection", "invited_at", "connected_at", "messaged_at", "replied_at", "enriched_at"]
           .map((c) => fill(c, "@" + c)).join(", ")} WHERE id = @id`,
    ).run({
      id: w.id, tags, email: o.email || null, linkedin_url: o.linkedin_url, custom_json: o.custom_json, do_not_contact: o.do_not_contact,
      ...Object.fromEntries(["phone", "birthday", "company", "status", "position", "headline", "region", "avatar_url", "connection", "invited_at", "connected_at", "messaged_at", "replied_at", "enriched_at"].map((c) => [c, x[c] ?? ""])),
    });
    // Eine Sperre, die nur an der Adresse oder Profil-URL des gelöschten Kontakts hing, geht auf den Behaltenen über
    const after = db.prepare("SELECT * FROM contacts WHERE id = ?").get(w.id) as unknown as C;
    if (wasBlocked && !matcher()(after)) db.prepare("UPDATE contacts SET do_not_contact = 1 WHERE id = ?").run(w.id);
    db.exec("COMMIT");
    return true;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function mergeDuplicates(dryRun = false): { merged: number; skipped: number; ambiguous: number } {
  const wax = db.prepare("SELECT * FROM contacts WHERE source = 'waalaxy'").all() as unknown as C[];
  const byName = new Map<string, C[]>();
  for (const w of wax) { const k = key(w); if (k) byName.set(accKey(w), [...(byName.get(accKey(w)) ?? []), w]); }
  const olds = db.prepare("SELECT * FROM contacts WHERE source != 'waalaxy'").all() as unknown as C[];
  let merged = 0, skipped = 0, ambiguous = 0;
  const oldByName = new Map<string, number>();
  for (const o of olds) oldByName.set(accKey(o), (oldByName.get(accKey(o)) ?? 0) + 1);

  for (const o of olds) {
    const k = accKey(o);
    const cands = byName.get(k) ?? [];
    if (!key(o) || !cands.length) continue;
    if (cands.length > 1 || (oldByName.get(k) ?? 0) > 1) { ambiguous++; continue; }
    const w = cands[0];
    const conflict = o.company && w.company && norm(o.company) !== norm(w.company) && !(o.avatar_url && o.avatar_url === w.avatar_url);
    if (conflict) { skipped++; continue; }
    if (dryRun) { merged++; continue; }
    if (mergeContacts(w.id, o.id)) merged++;
  }
  return { merged, skipped, ambiguous };
}

/** Beim Start und danach alle 6 Stunden. */
export function startMerge() {
  const run = () => { try { const r = mergeDuplicates(); if (r.merged) console.log(`[Dubletten] ${r.merged} zusammengeführt`); } catch (e) { console.error("[Dubletten]", (e as Error).message); } };
  setTimeout(run, 60_000);
  setInterval(run, 6 * 3600_000).unref();
}
