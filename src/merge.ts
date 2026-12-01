import { db } from "./db.ts";

/**
 * Dubletten zusammenführen: Ein Kontakt aus dem Posteingang (ohne Quelle) und ein Waalaxy-Kontakt mit demselben Namen
 * sind meist dieselbe Person, nur mit anderer Profiladresse (interne Kennung statt Profilname).
 * Zusammengeführt wird nur, wenn der Name genau einen Waalaxy-Kontakt trifft und Firma/Bild nicht widersprechen.
 * Der Waalaxy-Kontakt bleibt (er kennt die Vorgeschichte), Unterhaltungen, Termine, Kampagnen und Protokoll ziehen um.
 */
type C = {
  id: number; first_name: string; last_name: string; company: string; email: string | null; phone: string; birthday: string;
  custom_json: string; tags: string; avatar_url: string; linkedin_url: string | null; do_not_contact: number;
};
const key = (c: { first_name: string; last_name: string }) => `${c.first_name} ${c.last_name}`.replace(/\s+/g, " ").trim().toLowerCase();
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

export function mergeDuplicates(dryRun = false): { merged: number; skipped: number; ambiguous: number } {
  const wax = db.prepare("SELECT * FROM contacts WHERE source = 'waalaxy'").all() as unknown as C[];
  const byName = new Map<string, C[]>();
  for (const w of wax) { const k = key(w); if (k) byName.set(k, [...(byName.get(k) ?? []), w]); }
  const olds = db.prepare("SELECT * FROM contacts WHERE source != 'waalaxy'").all() as unknown as C[];
  let merged = 0, skipped = 0, ambiguous = 0;
  const oldByName = new Map<string, number>();
  for (const o of olds) oldByName.set(key(o), (oldByName.get(key(o)) ?? 0) + 1);

  for (const o of olds) {
    const k = key(o);
    const cands = byName.get(k) ?? [];
    if (!k || !cands.length) continue;
    if (cands.length > 1 || (oldByName.get(k) ?? 0) > 1) { ambiguous++; continue; }
    const w = cands[0];
    const conflict = o.company && w.company && norm(o.company) !== norm(w.company) && !(o.avatar_url && o.avatar_url === w.avatar_url);
    if (conflict) { skipped++; continue; }
    if (dryRun) { merged++; continue; }
    db.exec("BEGIN");
    try {
      for (const sql of RELINK) { try { db.prepare(sql).run({ "@w": w.id, "@o": o.id } as never); } catch (e) { if (!/no such table/.test((e as Error).message)) throw e; } }
      // Unterhaltungen zeigen künftig auf die Profiladresse des Waalaxy-Kontakts
      if (w.linkedin_url && o.linkedin_url) db.prepare("UPDATE inbox_conversations SET counterpart_address = ? WHERE contact_id = ? AND counterpart_address = ?").run(w.linkedin_url, w.id, o.linkedin_url);
      const tags = [...new Set([...w.tags.split(","), ...o.tags.split(",")].map((t) => t.trim()).filter(Boolean))].join(", ");
      db.prepare("DELETE FROM contacts WHERE id = ?").run(o.id); // vor dem Übertrag, damit die E-Mail frei wird
      db.prepare(
        `UPDATE contacts SET email = COALESCE(NULLIF(email, ''), ?), phone = CASE WHEN phone = '' THEN ? ELSE phone END,
           birthday = CASE WHEN birthday = '' THEN ? ELSE birthday END, custom_json = CASE WHEN custom_json IN ('', '[]') THEN ? ELSE custom_json END,
           company = CASE WHEN company = '' THEN ? ELSE company END, tags = ?, do_not_contact = MAX(do_not_contact, ?) WHERE id = ?`,
      ).run(o.email || null, o.phone, o.birthday, o.custom_json, o.company, tags, o.do_not_contact, w.id);
      db.exec("COMMIT");
      merged++;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  return { merged, skipped, ambiguous };
}

/** Beim Start und danach alle 6 Stunden. */
export function startMerge() {
  const run = () => { try { const r = mergeDuplicates(); if (r.merged) console.log(`[Dubletten] ${r.merged} zusammengeführt`); } catch (e) { console.error("[Dubletten]", (e as Error).message); } };
  setTimeout(run, 60_000);
  setInterval(run, 6 * 3600_000).unref();
}
