/**
 * Datenschutz für einzelne Kontakte: Auskunft/Export (Art. 15, 20 DSGVO) und vollständiges Löschen (Art. 17 DSGVO).
 * Löschen entfernt den Kontakt samt Unterhaltungen, Nachrichten, Terminen, Aktionsprotokoll und KI-Notizen.
 * Bewusst behalten: die Sperrliste (unsubscribes), damit eine Abmeldung nie verloren geht, und die
 * Versandkennungen (email_messages), damit alte Abmelde-Links weiter funktionieren.
 */
import { db } from "./db.ts";
import "./ai/store.ts"; // legt die KI-Tabellen an, falls noch nicht geschehen
import "./finder/finder.ts";
import "./email/store.ts";
import "./inbox/store.ts";
import "./calendar/store.ts";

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
    if (email && !emailIsShared(email, id, accountId)) db.prepare("DELETE FROM email_inbound WHERE lower(from_email) = ?").run(email);
    // enrollments, KI-Daten und Finder-Treffer fallen über ON DELETE CASCADE weg
    db.prepare("DELETE FROM contacts WHERE id = ? AND account_id = ?").run(id, accountId);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return true;
}
