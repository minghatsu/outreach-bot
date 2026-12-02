/**
 * Sequenzen: Prüfung beim Speichern, Bedingungen, A/B-Varianten und ihre Auswertung.
 */
import { db } from "./db.ts";
import type { Condition, Contact, Enrollment, Step, Target } from "./types.ts";

const TYPES = ["visit", "invite", "wait_accept", "message", "email", "wait", "follow", "like", "endorse", "if", "end"];
export const CONDITIONS: Condition[] = ["accepted", "has_email", "has_linkedin"];

const validTarget = (t: unknown, i: number, n: number): boolean =>
  t === "next" || t === "end" || (Number.isInteger(t) && (t as number) > i && (t as number) < n);

/** Prüft eine Sequenz beim Speichern. Sprünge gehen nur nach vorn, damit nie eine Schleife entsteht. */
export function validateSteps(steps: unknown): Step[] {
  if (!Array.isArray(steps) || steps.length === 0) throw new Error("Die Kampagne braucht mindestens einen Schritt. Bitte füge einen hinzu.");
  if (steps.length > 50) throw new Error("Das sind zu viele Schritte. Bitte nimm höchstens 50.");
  (steps as Step[]).forEach((s, i, all) => {
    if (!s || !TYPES.includes(s.type)) throw new Error(`Schritt ${i + 1} gibt es nicht. Bitte lösche ihn und füge ihn neu hinzu.`);
    // Texte müssen Text sein und Zahlen echte Zahlen, sonst stürzt der Planer erst beim Ausführen ab
    for (const f of ["note", "noteB", "text", "textB", "subject", "subjectB"] as const) {
      const v = (s as unknown as Record<string, unknown>)[f];
      if (v !== undefined && v !== null && typeof v !== "string") throw new Error(`Schritt ${i + 1}: „${f}“ muss ein Text sein. Bitte schreibe ihn neu.`);
      if (typeof v === "string" && v.length > (f.startsWith("subject") ? 500 : 20000)) throw new Error(`Schritt ${i + 1}: „${f}“ ist zu lang. Bitte kürze ihn.`);
    }
    if (s.type === "wait" && !(Number.isFinite(s.days) && s.days >= 0 && s.days <= 365)) {
      throw new Error(`Schritt ${i + 1}: Wartezeit muss zwischen 0 und 365 Tagen liegen. Bitte ändere die Zahl.`);
    }
    if (s.type === "wait_accept" && !(Number.isFinite(s.maxDays) && s.maxDays >= 0 && s.maxDays <= 365)) {
      throw new Error(`Schritt ${i + 1}: Wartezeit auf die Annahme muss zwischen 0 und 365 Tagen liegen. Bitte ändere die Zahl.`);
    }
    if (s.type === "invite") {
      if (s.note && s.note.length > 300) throw new Error("Die Einladungsnotiz ist zu lang. Bitte kürze sie auf höchstens 300 Zeichen.");
      if (s.noteB && s.noteB.length > 300) throw new Error("Die Einladungsnotiz für Variante B ist zu lang. Bitte kürze sie auf höchstens 300 Zeichen.");
    }
    if ((s as { again?: unknown }).again !== undefined && (s.type !== "message" || typeof s.again !== "boolean")) throw new Error(`Schritt ${i + 1}: „Noch einmal senden“ gibt es nur bei Nachrichten. Bitte stelle es aus.`);
    if (s.type === "if") {
      if (!CONDITIONS.includes(s.cond)) throw new Error(`Schritt ${i + 1}: Diese Bedingung gibt es nicht. Bitte wähle eine aus der Liste.`);
      if (!validTarget(s.then, i, all.length + 1) || !validTarget(s.else, i, all.length + 1)) {
        throw new Error(`Schritt ${i + 1}: Der Sprung muss zu einem späteren Schritt gehen. Bitte wähle einen weiter unten.`);
      }
    }
  });
  return steps as Step[];
}

/** Wertet eine Bedingung für einen Kontakt aus. */
export function evalCondition(cond: Condition, c: Contact): boolean {
  switch (cond) {
    case "accepted": return c.connection === "connected";
    case "has_email": return !!c.email;
    case "has_linkedin": return !!c.linkedin_url;
  }
}

/** Zielschritt für advance(): Nummer des nächsten Schritts (steps.length = Ende der Sequenz). */
export function targetIndex(t: Target, current: number, length: number): number {
  if (t === "end") return length;
  if (typeof t === "number" && t > current && t <= length) return t;
  return current + 1;
}

export const hasVariants = (s: Step): boolean =>
  (s.type === "invite" && !!s.noteB?.trim()) ||
  (s.type === "message" && !!s.textB?.trim()) ||
  (s.type === "email" && !!(s.textB?.trim() || s.subjectB?.trim()));

/** Ausgewogen verteilen: die Kampagne bekommt immer ungefähr gleich viele A und B. */
export function assignVariant(e: Enrollment): "A" | "B" {
  if (e.variant === "A" || e.variant === "B") return e.variant;
  const row = db.prepare(
    `SELECT SUM(variant = 'A') AS a, SUM(variant = 'B') AS b FROM enrollments WHERE campaign_id = ?`,
  ).get(e.campaign_id) as { a: number | null; b: number | null };
  const v = (row.a ?? 0) <= (row.b ?? 0) ? "A" : "B";
  db.prepare("UPDATE enrollments SET variant = ? WHERE id = ?").run(v, e.id);
  e.variant = v;
  return v;
}

/** Wählt die Fassung der Variante; fehlt B, gilt A. */
export function pick(variant: string | undefined, a: string | undefined, b: string | undefined): string {
  return variant === "B" && b?.trim() ? b : (a ?? "");
}

export interface AbSide { variant: "A" | "B"; reached: number; success: number; rate: number | null }
export interface AbResult {
  /** Welcher Schritt getestet wird (erster Schritt mit zwei Fassungen). */
  stepIndex: number;
  /** Woran der Gewinner gemessen wird. */
  metric: "accepted" | "replied";
  a: AbSide;
  b: AbSide;
  /** Mindestens so viele Kontakte je Variante, bevor ein Gewinner genannt wird. */
  minSample: number;
  winner: "A" | "B" | "none" | null;
}

export const AB_MIN_SAMPLE = 20;

/** Auswertung des A/B-Tests einer Kampagne; null, wenn kein Schritt zwei Fassungen hat. */
export function abStats(campaignId: number): AbResult | null {
  const row = db.prepare("SELECT steps_json FROM campaigns WHERE id = ?").get(campaignId) as { steps_json: string } | undefined;
  if (!row) return null;
  let steps: Step[];
  try { steps = JSON.parse(row.steps_json) as Step[]; } catch { return null; }
  const idx = steps.findIndex(hasVariants);
  if (idx < 0) return null;
  const metric = steps[idx].type === "invite" ? "accepted" : "replied";
  const side = (v: "A" | "B"): AbSide => {
    // erreicht = der getestete Schritt wurde bearbeitet (Kontakt ist weiter oder fertig); bei Einladungen zählt nur, wer wirklich eine bekam
    const r = db.prepare(
      `SELECT COUNT(*) AS reached,
              SUM(CASE WHEN ? = 'replied' THEN e.state = 'replied' ELSE c.connection = 'connected' END) AS success
       FROM enrollments e JOIN contacts c ON c.id = e.contact_id
       WHERE e.campaign_id = ? AND e.variant = ? AND (e.step_index > ? OR e.state != 'active')
         AND (? = 'replied' OR EXISTS (SELECT 1 FROM actions a WHERE a.contact_id = e.contact_id AND a.campaign_id = e.campaign_id
                                        AND a.type = 'invite' AND a.ok = 1))`,
    ).get(metric, campaignId, v, idx, metric) as { reached: number; success: number | null };
    const success = r.success ?? 0;
    return { variant: v, reached: r.reached, success, rate: r.reached ? success / r.reached : null };
  };
  const a = side("A"), b = side("B");
  let winner: AbResult["winner"] = null;
  if (a.reached >= AB_MIN_SAMPLE && b.reached >= AB_MIN_SAMPLE) {
    const diff = (a.rate ?? 0) - (b.rate ?? 0);
    winner = Math.abs(diff) < 0.02 ? "none" : diff > 0 ? "A" : "B";
  }
  return { stepIndex: idx, metric, a, b, minSample: AB_MIN_SAMPLE, winner };
}
