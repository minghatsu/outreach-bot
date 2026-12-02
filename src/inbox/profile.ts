/**
 * Kontakte im Hintergrund mit LinkedIn-Profildaten füllen (Position, Firma, Headline, Region, Profilbild).
 * Schonend: höchstens ein Profil alle 5–10 Minuten, höchstens 15 am Tag (beim Nachholen von mehr als 20 Kontakten: alle 8–15 Minuten, höchstens 40 am Tag), nur tagsüber, nie parallel zum
 * Planer-Stopp oder bei einer Warnung von LinkedIn. Nur Kontakte, mit denen es eine Unterhaltung gibt,
 * und (Regel „Profildaten nach Annahme“, je Konto schaltbar) Kontakte, die in den letzten 60 Tagen eine Einladung angenommen haben.
 * Gesperrte Kontakte („Nicht kontaktieren“) werden nie besucht.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { db, DATA_DIR, getAccountSetting, getSetting, logAction, setAccountSetting, setSetting } from "../db.ts";
import { canDo } from "../limits.ts";
import { blockReason } from "../watchdog.ts";
import { currentAccountId } from "../scope.ts";
import { isPaused, pause } from "../engine.ts";
import * as li from "../linkedin.ts";
import * as store from "./store.ts";
import { normalizeLinkedInUrl } from "../csv.ts";
import { matcher } from "../blocklist/store.ts";
import { careLog, getCare, markProfileGone } from "../care.ts";

export interface ParsedProfile {
  headline: string;
  region: string;
  company: string;
  position: string;
}

const DEGREE = /^(·.*|\(?[123]\.?\)?|[123]\.\s?Grad|(1st|2nd|3rd)|·?\s?(1st|2nd|3rd)\b.*|\d\.\s?Grad.*)$/i;
const NOISE = /^(kontaktinfo|kontaktinformationen|contact info|nachricht|message|vernetzen|connect|folgen|follow|mehr|more|ausstehend|pending|premium|gemeinsame kontakte|\d+\+? (follower|kontakte|connections)|er\/ihm|sie\/ihr|he\/him|she\/her|they\/them)$/i;

const dedupe = (lines: string[]) => lines.filter((l, i) => l !== lines[i - 1]);

/** Wertet den Text der Profilseite aus. Bewusst tolerant: was nicht erkannt wird, bleibt leer. */
export function parseProfileText(text: string, name = ""): ParsedProfile {
  const lines = dedupe(text.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean));
  const out: ParsedProfile = { headline: "", region: "", company: "", position: "" };
  let start = name ? lines.findIndex((l) => l === name) : -1;
  if (start < 0) start = 0;
  const top = lines.slice(start + 1, start + 14);
  const head = top.find((l) => !DEGREE.test(l) && !NOISE.test(l) && l.length > 3 && l !== name);
  if (head) out.headline = head.slice(0, 300);
  // Ort: die Zeile direkt vor „Kontaktinfo“
  // (bei LinkedIn steht dazwischen meist eine Zeile „·“)
  const ci = top.findIndex((l) => /^(kontaktinfo(rmationen)?|contact info)$/i.test(l));
  for (let j = ci - 1; ci > 0 && j >= 0; j--) {
    if (DEGREE.test(top[j]) || NOISE.test(top[j])) continue;
    if (top[j] !== out.headline) out.region = top[j].slice(0, 200);
    break;
  }
  // Berufserfahrung: erster Eintrag = aktuelle Stelle
  const ei = lines.findIndex((l) => /^(berufserfahrung|erfahrung|experience)$/i.test(l));
  if (ei >= 0) {
    const TYPE = /^(vollzeit|teilzeit|selbstständig|selbständig|freiberuflich|freelance|praktikum|werkstudent|befristet|ausbildung|full-time|part-time|self-employed|internship|contract)\b|^\d+\s+(jahre?|monate?|yrs?|mos?)\b/i;
    const DATE = /^(\d{4}|(jan|feb|mär|apr|mai|jun|jul|aug|sep|okt|nov|dez|mar|may|oct|dec)\.?\s+\d{4}|seit|since)/i;
    const l1 = lines[ei + 1] ?? "", l2 = lines[ei + 2] ?? "", l3 = lines[ei + 3] ?? "";
    if (TYPE.test(l2.split("·")[0].trim()) || TYPE.test(l2)) {
      // gruppiertes Layout: Firma, Anstellungsart/Dauer, dann die Rolle(n)
      out.company = l1.split("·")[0].trim().slice(0, 120);
      const LOC = /^(remote|hybrid|vor ort|on-?site)$|,\s*(deutschland|germany|österreich|schweiz|bayern)\b|^metropolregion\b|\bund umgebung$/i;
      let role = l3 && !DATE.test(l3) && !LOC.test(l3) && !TYPE.test(l3) && l3.length <= 120 ? l3 : "";
      // sonst: die Zeile, auf die direkt ein Zeitraum folgt
      for (let k = ei + 3; !role && k < Math.min(lines.length - 1, ei + 12); k++) {
        if (DATE.test(lines[k + 1]) && !DATE.test(lines[k]) && !LOC.test(lines[k]) && !TYPE.test(lines[k]) && lines[k].length <= 120) role = lines[k];
      }
      out.position = role;
    } else {
      const comp = l2.split("·")[0].trim();
      if (l1 && l1.length <= 120) out.position = l1;
      if (comp && comp.length <= 120 && !DATE.test(comp)) out.company = comp;
    }
  }
  if (!out.company && out.headline) {
    const m = out.headline.match(/(?:\s(?:bei|at)\s|\s@\s?)([^|•·,]{2,80})/i);
    if (m) out.company = m[1].trim();
  }
  if (!out.position && out.headline) out.position = out.headline.split(/\s*[|•·]\s*/)[0].replace(/\s(?:bei|at)\s.*$/i, "").slice(0, 120);
  return out;
}

/** Normaltempo für neue Kontakte. */
const PER_DAY = 15;
/** Nachholen vieler Kontakte auf Wunsch von Sascha: mehr pro Tag und kürzere Abstände, mit Stopp bei jeder LinkedIn-Warnung. */
const CATCHUP_FROM = 20;
const CATCHUP_PER_DAY = 40;

/** Wer noch Profildaten braucht: hat eine Unterhaltung, oder hat kürzlich eine Einladung angenommen (Regel). */
const WANTED = `k.account_id = ? AND k.do_not_contact = 0 AND k.enriched_at = '' AND k.enrich_tries < 2 AND k.headline = '' AND k.linkedin_url LIKE 'https://www.linkedin.com/in/_%'
  AND (EXISTS (SELECT 1 FROM inbox_conversations c WHERE c.contact_id = k.id)
       OR (? = 1 AND k.connection = 'connected' AND k.connected_at != '' AND k.connected_at >= datetime('now', '-60 days')))`;
const wantedArgs = (withAccepted = true) => [currentAccountId(), withAccepted && getCare().enrich ? 1 : 0] as [number, number];

/** Wie viele Kontakte noch auf ihre Profildaten warten. */
export function backlogCount(): number {
  const r = db.prepare(
    `SELECT COUNT(*) AS n FROM contacts k
     WHERE ${WANTED}`).get(...wantedArgs(false)) as { n: number }; // Nachholtempo nur für Kontakte mit Unterhaltung
  return Number(r.n);
}
const catchingUp = () => backlogCount() > CATCHUP_FROM;
const dayKey = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
const normUrl = (u: string) => { const m = u.match(/^(https:\/\/www\.linkedin\.com\/in\/[^/?#]+)/); return m ? `${m[1]}/` : ""; };

/** Nächster Kontakt ohne Profildaten (neueste Unterhaltung zuerst). Wer auf einer Sperrliste steht (Person, Firma, Domain, Stichwort), wird nie besucht. */
export function nextToEnrich(): { id: number; linkedin_url: string; conv_id: number | null; thread_url: string | null } | null {
  const rows = db.prepare(
    `SELECT k.*, (SELECT c.id FROM inbox_conversations c WHERE c.contact_id = k.id ORDER BY c.last_at DESC LIMIT 1) AS conv_id,
            (SELECT c.thread_url FROM inbox_conversations c WHERE c.contact_id = k.id ORDER BY c.last_at DESC LIMIT 1) AS thread_url
     FROM contacts k
     WHERE ${WANTED}
     ORDER BY COALESCE((SELECT max(c.last_at) FROM inbox_conversations c WHERE c.contact_id = k.id), k.connected_at) DESC LIMIT 5000`).all(...wantedArgs()) as unknown as
    (Parameters<ReturnType<typeof matcher>>[0] & { id: number; linkedin_url: string; conv_id: number | null; thread_url: string | null })[];
  const blocked = matcher();
  const r = rows.find((c) => !blocked(c));
  return r ? { id: r.id, linkedin_url: r.linkedin_url, conv_id: r.conv_id, thread_url: r.thread_url } : null;
}

let running = false;

/** Reichert genau einen Kontakt an. Gibt zurück, ob etwas getan wurde. */
export async function enrichOne(): Promise<boolean> {
  if (running) return false;
  const used = getAccountSetting<{ day: string; n: number }>("profileEnrich", { day: "", n: 0 });
  const n = used.day === dayKey() ? used.n : 0;
  if (n >= (catchingUp() ? CATCHUP_PER_DAY : PER_DAY)) return false;
  const hour = new Date().getHours();
  if (hour < 7 || hour >= 22) return false;
  if (isPaused().paused || (await li.sessionStatus()).loggedIn === false) return false;
  // Profilbesuche zählen mit den übrigen Besuchen: Selektoren-Wächter und Tages-/Wochenlimit für „visit“ gelten auch hier
  if (blockReason("visit") || !canDo("visit")) return false;
  if (li.hasDriver()) return false; // Probelauf: keinen echten Browser öffnen
  const c = nextToEnrich();
  if (!c) return false;
  let url = normUrl(c.linkedin_url);
  running = true;
  try {
    setAccountSetting("profileEnrich", { day: dayKey(), n: n + 1 });
    db.prepare("UPDATE contacts SET enrich_tries = enrich_tries + 1 WHERE id = ?").run(c.id);
    if (!url) { db.prepare("UPDATE contacts SET enriched_at = datetime('now') WHERE id = ?").run(c.id); return true; }
    let raw: Awaited<ReturnType<typeof li.readProfile>>;
    try {
      // Kleingeschriebene interne Kennung (ACoAA…) führt ins Leere: erst die richtige Adresse aus der Unterhaltung holen
      const slug = url.match(/\/in\/([^/]+)\//)?.[1] ?? "";
      if (/^acoa/i.test(slug) && slug === slug.toLowerCase()) {
        const t = c.thread_url ? await li.readThread(c.thread_url) : null;
        if (t && "danger" in t) { pause(t.danger); return true; }
        const real = t?.profileUrl ? normalizeLinkedInUrl(t.profileUrl) : "";
        if (!real || real.toLowerCase() !== url.toLowerCase()) {
          console.error(`[Inbox/Profil] Kontakt ${c.id}: richtige Profiladresse nicht gefunden`);
          db.prepare("UPDATE contacts SET enriched_at = datetime('now') WHERE id = ? AND enrich_tries >= 2").run(c.id);
          return true;
        }
        if (real !== url) {
          try { db.prepare("UPDATE contacts SET linkedin_url = ? WHERE id = ?").run(real, c.id); } catch { /* vergeben */ }
          if (c.conv_id) db.prepare("UPDATE inbox_conversations SET counterpart_address = ? WHERE id = ?").run(real, c.conv_id);
          url = real;
        }
      }
      raw = await li.readProfile(url);
    } catch (e) {
      console.error(`[Inbox/Profil] Kontakt ${c.id}:`, (e as Error).message);
      // Ladefehler: beim zweiten Mal aufgeben, damit die Karte nicht ewig „wird geholt“ zeigt
      db.prepare("UPDATE contacts SET enriched_at = datetime('now') WHERE id = ? AND enrich_tries >= 2").run(c.id);
      return true;
    }
    if ("danger" in raw) { pause(raw.danger); return true; }
    logAction("visit", true, "Profildaten geholt", c.id); // zählt zum Besuchslimit des Planers
    if ("skip" in raw) {
      console.error(`[Inbox/Profil] Kontakt ${c.id} übersprungen: ${raw.skip}`);
      if (raw.skip === "Profil nicht gefunden") markProfileGone(c.id);
      db.prepare("UPDATE contacts SET enriched_at = datetime('now') WHERE id = ? AND enrich_tries >= 2").run(c.id);
      return true;
    }
    const p = parseProfileText(raw.text, raw.name);
    // Zur Fehlersuche: Struktur der ersten Profile lokal ablegen (nur Zeilen von Name bis Berufserfahrung, nur auf diesem PC)
    try {
      const n = getSetting<number>("profileSamples2", 0);
      const lsAll = raw.text.split("\n").map((l) => l.trim());
      if (n < 3 && !lsAll.some((l) => /^(berufserfahrung|erfahrung|experience)$/i.test(l))) {
        const ls = raw.text.split("\n").map((l) => l.trim()).filter(Boolean);
        const ei = ls.findIndex((l) => /^(berufserfahrung|erfahrung|experience)$/i.test(l));
        const i0 = Math.max(0, ls.findIndex((l) => l === raw.name));
        writeFileSync(path.join(DATA_DIR, `profil-ohne-erfahrung-${n + 1}.txt`), ls.slice(i0, i0 + 80).join("\n"));
        setSetting("profileSamples2", n + 1);
      }
    } catch { /* nicht kritisch */ }
    db.prepare(
      `UPDATE contacts SET headline = ?, region = CASE WHEN region = '' THEN ? ELSE region END,
         company = CASE WHEN company = '' THEN ? ELSE company END,
         position = CASE WHEN position = '' THEN ? ELSE position END,
         enriched_at = datetime('now'),
         stale_at = CASE WHEN stale_why = 'profil' THEN '' ELSE stale_at END, stale_why = CASE WHEN stale_why = 'profil' THEN '' ELSE stale_why END WHERE id = ?`).run(p.headline, p.region, p.company, p.position, c.id);
    if (raw.avatarUrl && c.conv_id) {
      const conv = store.getConversation(c.conv_id);
      if (conv && !conv.avatar_url) store.updateConversation(conv.id, { avatar_url: raw.avatarUrl });
    }
    if (!c.conv_id) {
      // Kontakt nach Annahme einer Einladung (noch keine Unterhaltung): Bild am Kontakt selbst merken, Abruf protokollieren
      if (raw.avatarUrl) db.prepare("UPDATE contacts SET avatar_url = ? WHERE id = ? AND avatar_url = ''").run(raw.avatarUrl, c.id);
      careLog(`Profildaten zu Kontakt ${c.id} nach Annahme der Einladung geholt`);
    }
    return true;
  } finally {
    running = false;
  }
}

/** Nächster Abruf: beim Nachholen 1,5 bis 3 Minuten, sonst 5 bis 10 Minuten. */
export const nextEnrichDelayMs = () => (catchingUp() ? 8 + Math.random() * 7 : 10 + Math.random() * 10) * 60_000;
