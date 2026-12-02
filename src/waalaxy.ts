import { db } from "./db.ts";
import { currentAccountId } from "./scope.ts";
import { normalizeLinkedInUrl } from "./csv.ts";
import type { Problem } from "./importlog.ts";

/** Erkennt die Exportdatei von Waalaxy (Spalte "linkedinUrl" plus "profileStatus"). */
export const isWaalaxyExport = (rows: Record<string, string>[]) =>
  rows.length > 0 && "linkedinUrl" in rows[0] && ("profileStatus" in rows[0] || "prospectList" in rows[0]);

const yes = (v: string) => /^(yes|ja|true|1)$/i.test(v.trim());
const clip = (v: string, n: number) => v.replace(/\s+/g, " ").trim().slice(0, n);
const date = (v: string) => (/^\d{4}-\d{2}-\d{2}/.test(v.trim()) ? v.trim().slice(0, 10) : "");
const STATES = new Set(["interested", "later_interested", "not_interested", "replied", "finalized"]);
const CONNECTIONS = new Set(["connected", "pending", "not_connected"]);
const UNKNOWN_DATE = "1970-01-01"; // "ja, aber Datum unbekannt"

/**
 * Waalaxy-Import: Kontakte mit Liste (als Tag), Status, Verbindungsstand und Vorgeschichte.
 * Wer schon eingeladen, verbunden, angeschrieben oder geantwortet hat, wird von Kampagnen nicht noch einmal angesprochen (siehe engine.ts).
 */
export function importWaalaxy(rows: Record<string, string>[]) {
  const find = db.prepare("SELECT id, tags, account_id FROM contacts WHERE linkedin_url = ?");
  const insert = db.prepare(
    `INSERT INTO contacts (first_name, last_name, company, position, linkedin_url, email, phone, region, headline, gender,
       avatar_url, tags, status, connection, invited_at, connected_at, messaged_at, replied_at, source, enriched_at, account_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'waalaxy', ?, ?)`);
  const update = db.prepare(
    `UPDATE contacts SET
       first_name = CASE WHEN first_name = '' THEN ? ELSE first_name END,
       last_name = CASE WHEN last_name = '' THEN ? ELSE last_name END,
       company = CASE WHEN company = '' THEN ? ELSE company END,
       position = CASE WHEN position = '' THEN ? ELSE position END,
       email = COALESCE(NULLIF(email, ''), ?),
       phone = CASE WHEN phone = '' THEN ? ELSE phone END,
       region = CASE WHEN region = '' THEN ? ELSE region END,
       headline = CASE WHEN headline = '' THEN ? ELSE headline END,
       gender = CASE WHEN gender = '' THEN ? ELSE gender END,
       avatar_url = CASE WHEN avatar_url = '' THEN ? ELSE avatar_url END,
       tags = ?, status = ?, connection = ?, invited_at = ?, connected_at = ?, messaged_at = ?, replied_at = ?,
       source = CASE WHEN source = '' THEN 'waalaxy' ELSE source END
     WHERE id = ?`);
  const emailTaken = db.prepare("SELECT 1 FROM contacts WHERE lower(email) = lower(?) AND linkedin_url IS NOT ?");

  let created = 0, updated = 0, skipped = 0, alreadyContacted = 0;
  const createdIds: number[] = [];
  const problems: Problem[] = [];
  const skip = (i: number, reason: string) => { skipped++; problems.push({ row: i + 2, reason, skipped: true }); };
  const lists = new Map<string, number>();
  db.exec("BEGIN");
  try {
    for (const [i, r] of rows.entries()) {
      const url = normalizeLinkedInUrl(r.linkedinUrl ?? "");
      const first = clip(r.firstName ?? "", 100), last = clip(r.lastName ?? "", 100);
      if (!url) { skip(i, r.linkedinUrl ? "Die LinkedIn-Adresse ist kein Profil-Link" : "Keine LinkedIn-Adresse"); continue; }
      if (!first && !last) { skip(i, "Kein Name"); continue; }
      let email = clip(r.linkedinEmail || r.proEmail || "", 200);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || emailTaken.get(email, url)) email = "";
      const list = clip(r.prospectList ?? "", 80);
      const state = STATES.has(r.state) ? r.state : "";
      const conn = CONNECTIONS.has(r.profileStatus) ? r.profileStatus : "";
      const sent = yes(r.messageSent ?? "") || !!date(r.firstMessageAt ?? "") || !!date(r.lastLinkedinMessageSentDate ?? "");
      const messaged = sent ? date(r.firstMessageAt) || date(r.lastLinkedinMessageSentDate) || UNKNOWN_DATE : "";
      const replied = yes(r.messageReplied ?? "") || !!date(r.lastLinkedinReplyDate ?? "")
        ? date(r.lastLinkedinReplyDate) || date(r.lastReplyDetectedDate) || UNKNOWN_DATE : "";
      if (messaged || replied || conn === "connected" || conn === "pending") alreadyContacted++;
      const gender = /^(male|female)$/i.test(r.gender ?? "") ? r.gender.toLowerCase() : "";
      const avatar = /^https:\/\/\S+$/.test(r.profilePictureUrl ?? "") ? r.profilePictureUrl.slice(0, 1000) : "";
      const f = {
        company: clip(r.company_name ?? "", 200), position: clip(r.occupation ?? "", 200), phone: clip(r.phoneNumbers ?? "", 50),
        region: clip(r.location ?? "", 200), headline: clip(r.job_title ?? "", 300),
      };
      const extra = clip(r.tags ?? "", 200).split(/[,;]/).map((t) => t.trim()).filter(Boolean);
      const existing = find.get(url) as { id: number; tags: string; account_id: number } | undefined;
      // Gehört die Person schon zu einem anderen LinkedIn-Konto, bleibt sie dort (nie zwei Konten auf dieselbe Person)
      if (existing && existing.account_id !== currentAccountId()) { skip(i, "Gehört schon zu einem anderen LinkedIn-Konto"); continue; }
      const tags = [...new Set([...(existing?.tags ?? "").split(",").map((t) => t.trim()).filter(Boolean), ...(list ? [list] : []), ...extra])].join(", ");
      if (list) lists.set(list, (lists.get(list) ?? 0) + 1);
      if (existing) {
        update.run(first, last, f.company, f.position, email || null, f.phone, f.region, f.headline, gender, avatar,
          tags, state, conn, date(r.connectionRequestDate ?? ""), date(r.connectedAt ?? ""), messaged, replied, existing.id);
        updated++;
      } else {
        const res = insert.run(first, last, f.company, f.position, url, email || null, f.phone, f.region, f.headline, gender, avatar,
          tags, state, conn, date(r.connectionRequestDate ?? ""), date(r.connectedAt ?? ""), messaged, replied,
          f.headline || f.region ? new Date().toISOString().replace("T", " ").slice(0, 19) : "", currentAccountId());
        createdIds.push(Number(res.lastInsertRowid));
        created++;
      }
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return { source: "waalaxy", imported: created + updated, created, updated, skipped, alreadyContacted, total: rows.length, lists: Object.fromEntries(lists), createdIds, problems };
}
