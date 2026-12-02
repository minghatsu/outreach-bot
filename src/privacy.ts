/**
 * Datenschutz für einzelne Kontakte: Auskunft/Export (Art. 15, 20 DSGVO) und vollständiges Löschen (Art. 17 DSGVO).
 * Löschen entfernt den Kontakt samt Unterhaltungen, Nachrichten, Terminen, Aktionsprotokoll und KI-Notizen.
 * Mails an den Kontakt im Postausgang und Kopien für Webhooks werden ebenfalls entfernt.
 * Bewusst behalten: die Sperrliste (unsubscribes), damit eine Abmeldung nie verloren geht, und die
 * Versandkennungen (email_messages), damit alte Abmelde-Links weiter funktionieren.
 */
import express from "express";
import { db, getSetting, setSetting } from "./db.ts";
import { audit, listAudit, pruneAudit } from "./audit.ts";
import "./ai/store.ts"; // legt die KI-Tabellen an, falls noch nicht geschehen
import "./finder/finder.ts";
import "./email/store.ts";
import "./inbox/store.ts";
import "./calendar/store.ts";
import "./integrations/store.ts";
import "./inbox/scheduled.ts";
import { purgeForEmail, pruneOutbox } from "./mailclient/outbox.ts";

type Row = Record<string, unknown>;
const all = (sql: string, ...args: unknown[]) => db.prepare(sql).all(...(args as never[])) as Row[];

function ownContact(id: number, accountId: number): Row | undefined {
  return db.prepare("SELECT * FROM contacts WHERE id = ? AND account_id = ?").get(id, accountId) as Row | undefined;
}

/**
 * Versand- und Eingangsprotokoll der Mail-Postfächer sind nicht nach Team-Konto getrennt, sondern nur nach Adresse.
 * Hat ein anderes Konto einen Kontakt mit derselben Adresse, gehören diese Zeilen nicht allein diesem Kontakt:
 * dann werden sie weder exportiert noch gelöscht (sonst würden Daten eines anderen Teams offengelegt oder gelöscht).
 */
function emailIsShared(email: string, id: number, accountId: number): boolean {
  if (!email) return false;
  return db.prepare("SELECT 1 FROM contacts WHERE lower(email) = ? AND account_id != ? AND id != ?").get(email, accountId, id) !== undefined;
}

/** Unterhaltungen dieses Kontakts im eigenen Konto: per Verknüpfung oder nur über Mailadresse/LinkedIn-Adresse (noch nicht verknüpft). */
function convSelector(contact: Row, id: number, accountId: number): { where: string; args: unknown[] } {
  const addrs = [contact.email, contact.linkedin_url].filter((v): v is string => typeof v === "string" && v !== "").map((v) => v.toLowerCase());
  const byAddr = addrs.length ? ` OR (contact_id IS NULL AND lower(counterpart_address) IN (${addrs.map(() => "?").join(",")}))` : "";
  return { where: `account_id = ? AND (contact_id = ?${byAddr})`, args: [accountId, id, ...addrs] };
}

/** Alle Daten zu einem Kontakt als Objekt (für den Download). Gibt null zurück, wenn es ihn nicht gibt. */
export function exportContact(id: number, accountId: number): Row | null {
  const contact = ownContact(id, accountId);
  if (!contact) return null;
  const sel = convSelector(contact, id, accountId);
  const convs = all(`SELECT * FROM inbox_conversations WHERE ${sel.where}`, ...sel.args);
  const email = typeof contact.email === "string" ? contact.email.toLowerCase() : "";
  const mailLogs = email && !emailIsShared(email, id, accountId);
  return {
    exportiert_am: new Date().toISOString(),
    kontakt: contact,
    kampagnen: all(
      "SELECT k.name AS kampagne, e.state, e.step_index FROM enrollments e JOIN campaigns k ON k.id = e.campaign_id WHERE e.contact_id = ?", id),
    aktionen: all("SELECT type, ok, detail, at, campaign_id FROM actions WHERE contact_id = ? ORDER BY id", id),
    unterhaltungen: convs.map((c) => ({
      ...c,
      nachrichten: all("SELECT direction, sender_name, sender_address, subject, body, at FROM inbox_messages WHERE conversation_id = ? ORDER BY at, id", c.id),
    })),
    termine: all("SELECT * FROM appointments WHERE contact_id = ? AND account_id = ?", id, accountId),
    notizen: all("SELECT body, author, created_at FROM contact_notes WHERE contact_id = ? AND account_id = ? ORDER BY id", id, accountId),
    geplante_nachrichten: all(`SELECT body, send_at, status FROM inbox_scheduled WHERE conversation_id IN (SELECT id FROM inbox_conversations WHERE ${sel.where}) ORDER BY id`, ...sel.args),
    postausgang: email && !emailIsShared(email, id, accountId)
      ? all("SELECT recipients, subject, send_at, status FROM mail_outbox WHERE lower(recipients) LIKE ? ESCAPE '\\' ORDER BY id", `%${email.replace(/[\\%_]/g, "\\$&")}%`) : [],
    weitergabe_an_webhooks: all("SELECT event, status, created_at, sent_at FROM integration_deliveries WHERE json_extract(payload_json, '$.contact.id') = ? ORDER BY id", id),
    adresssuche: all("SELECT provider, email, status, at FROM finder_results WHERE contact_id = ?", id),
    ki_notizen: all("SELECT notes FROM ai_contact_context WHERE contact_id = ?", id),
    ki_vorschlaege: all("SELECT kind, text, chosen FROM ai_suggestions WHERE contact_id = ?", id),
    gesendete_mails: mailLogs ? all("SELECT account, subject, at FROM email_messages WHERE lower(to_email) = ? ORDER BY id", email) : [],
    auf_sperrliste: email ? db.prepare("SELECT 1 FROM unsubscribes WHERE lower(email) = ?").get(email) !== undefined : false,
  };
}

/** Löscht den Kontakt und alles, was an ihm hängt. Gibt zurück, ob es ihn gab. */
export function eraseContact(id: number, accountId: number): boolean {
  const contact = ownContact(id, accountId);
  if (!contact) return false;
  const email = typeof contact.email === "string" ? contact.email.toLowerCase() : "";
  db.exec("BEGIN");
  try {
    // Nachrichten und Reaktionen gehen über ON DELETE CASCADE mit den Unterhaltungen
    const sel = convSelector(contact, id, accountId);
    db.prepare(`DELETE FROM inbox_conversations WHERE ${sel.where}`).run(...(sel.args as never[]));
    db.prepare("DELETE FROM appointments WHERE contact_id = ? AND account_id = ?").run(id, accountId);
    db.prepare("DELETE FROM actions WHERE contact_id = ?").run(id);
    if (email && !emailIsShared(email, id, accountId)) {
      db.prepare("DELETE FROM email_inbound WHERE lower(from_email) = ?").run(email);
      purgeForEmail(email); // auch noch wartende Mails: sie gehen nach dem Löschen nicht mehr raus
    }
    // Kopien der Ereignisse für Webhooks enthalten Name, Firma und Adressen des Kontakts
    db.prepare("DELETE FROM integration_deliveries WHERE json_extract(payload_json, '$.contact.id') = ?").run(id);
    // enrollments, KI-Daten und Finder-Treffer fallen über ON DELETE CASCADE weg
    db.prepare("DELETE FROM contacts WHERE id = ? AND account_id = ?").run(id, accountId);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return true;
}

// ---- Aufbewahrungsfrist: angeschriebene Kontakte ohne Antwort nach X Monaten Inaktivität löschen (Standard: aus) ----
export const RETENTION_OPTIONS = [6, 12, 18, 24, 36];
export const retentionMonths = (): number => Number(getSetting("retention_months", 0)) || 0;

/**
 * Nur Kontakte, bei denen nie etwas zurückkam und die nichts mehr laufen haben:
 * keine Antwort (LinkedIn oder E-Mail), kein Termin, keine laufende Kampagne, nicht auf der Sperrliste.
 * Wer sich gemeldet hat, bleibt, bis jemand ihn bewusst löscht.
 */
export const DUE_SQL = `
  FROM contacts c
  WHERE c.do_not_contact = 0 AND c.replied_at = '' AND c.status = ''
    AND NOT EXISTS (SELECT 1 FROM enrollments e WHERE e.contact_id = c.id AND e.state IN ('active', 'replied', 'unsubscribed'))
    AND (EXISTS (SELECT 1 FROM actions x WHERE x.contact_id = c.id) OR EXISTS (SELECT 1 FROM enrollments e2 WHERE e2.contact_id = c.id)) -- nur wer wirklich angeschrieben wurde
    AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.contact_id = c.id)
    AND NOT EXISTS (SELECT 1 FROM inbox_conversations v JOIN inbox_messages m ON m.conversation_id = v.id WHERE v.account_id = c.account_id AND (v.contact_id = c.id OR (v.contact_id IS NULL AND lower(v.counterpart_address) IN (lower(c.email), lower(c.linkedin_url)))) AND m.direction = 'in')
    AND NOT (c.email IS NOT NULL AND EXISTS (SELECT 1 FROM email_inbound i WHERE lower(i.from_email) = lower(c.email)))
    AND NOT (c.email IS NOT NULL AND EXISTS (SELECT 1 FROM unsubscribes u WHERE lower(u.email) = lower(c.email)))
    AND datetime(max(c.created_at,
          COALESCE((SELECT max(at) FROM actions WHERE contact_id = c.id), ''),
          COALESCE((SELECT max(m.at) FROM inbox_conversations v JOIN inbox_messages m ON m.conversation_id = v.id WHERE v.account_id = c.account_id AND (v.contact_id = c.id OR (v.contact_id IS NULL AND lower(v.counterpart_address) IN (lower(c.email), lower(c.linkedin_url))))), '')))
        < datetime('now', ?)`;

export function countDue(months: number): number {
  return (db.prepare(`SELECT COUNT(*) AS n ${DUE_SQL}`).get(`-${months} months`) as { n: number }).n;
}

/** Löscht fällige Kontakte (höchstens 200 pro Lauf) und protokolliert jede Löschung ohne Namen. */
export function runRetention(): number {
  const months = retentionMonths();
  if (!months) return 0;
  const rows = db.prepare(`SELECT c.id, c.account_id ${DUE_SQL} LIMIT 200`).all(`-${months} months`) as { id: number; account_id: number }[];
  let n = 0;
  for (const r of rows) {
    if (eraseContact(r.id, r.account_id)) { n++; audit("Automatik", "erase", `Kontakt ${r.id} nach ${months} Monaten ohne Antwort gelöscht`); }
  }
  return n;
}

export function startRetention(): void {
  const run = () => {
    try { pruneAudit(); } catch (e) { console.error("[Protokoll]", (e as Error).message); }
    try { pruneOutbox(); db.prepare("DELETE FROM integration_deliveries WHERE status != 'pending' AND created_at < datetime('now', '-30 days')").run(); } catch (e) { console.error("[Aufräumen]", (e as Error).message); }
    try { runRetention(); } catch (e) { console.error("[Aufbewahrung]", (e as Error).message); }
  };
  setTimeout(run, 120_000).unref();
  setInterval(run, 6 * 3600_000).unref();
}

export const privacyRouter = express.Router();
const state = (preview?: number) => {
  const months = retentionMonths();
  const p = preview !== undefined && (preview === 0 || RETENTION_OPTIONS.includes(preview)) ? preview : months;
  return { months, options: RETENTION_OPTIONS, due: p ? countDue(p) : 0, log: listAudit({ kind: "erase", limit: 30 }) };
};
privacyRouter.get("/", (req, res) => res.json(state(req.query.months === undefined ? undefined : Number(req.query.months))));
privacyRouter.post("/retention", (req, res) => {
  const m = Number(req.body?.months);
  if (m !== 0 && !RETENTION_OPTIONS.includes(m)) return res.status(400).json({ error: "Diese Aufbewahrungsfrist gibt es nicht. Bitte wähle eine Frist aus der Liste." });
  setSetting("retention_months", m);
  audit(String(res.locals.who?.name ?? "Inhaber"), "privacy", m ? `Automatisches Löschen nach ${m} Monaten eingeschaltet` : "Automatisches Löschen ausgeschaltet");
  res.json(state());
});
