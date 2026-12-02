/**
 * Der Planer: eine einzige globale Warteschlange über alle Kampagnen (wie bei Waalaxy).
 * Pro Durchlauf wird höchstens EINE Aktion ausgeführt, danach folgt eine zufällige Pause.
 */
import { blockReason as listBlockReason } from "./blocklist/store.ts";
import { recordActionFailure } from "./problems.ts";
import { db, getSetting, setSetting, getAccountSetting, setAccountSetting, logAction } from "./db.ts";
import { currentAccountId, withAccount } from "./scope.ts";
import { canDo, getLimits, isWorkingTime, randomDelayMs, toSqlUtc } from "./limits.ts";
import { render } from "./templates.ts";
import * as li from "./linkedin.ts";
import * as mail from "./email.ts";
import { loadAccounts } from "./email/accounts.ts";
import * as inboxHooks from "./inbox/hooks.ts";
import { blockReason } from "./watchdog.ts";
import { getProtection, noteAllowed, openInviteCapReached, withdrawCandidates, withdrawnToday } from "./protection.ts";
import { assignVariant, evalCondition, hasVariants, pick, targetIndex } from "./sequences.ts";
import type { ActionType, Contact, Enrollment, Step, StepResult } from "./types.ts";
import { sleep, withTimeout } from "./util.ts";
import * as ausfall from "./ausfall.ts";

const DAY = 24 * 3600 * 1000;
const COND_TEXT = { accepted: "Einladung angenommen", has_email: "E-Mail vorhanden", has_linkedin: "LinkedIn-Profil vorhanden" };

/** Pause gilt je LinkedIn-Konto: ein Captcha beim einen Konto hält das andere nicht an. */
export function isPaused(): { paused: boolean; reason?: string } {
  // Streikt der Speicher (Platte voll, Datenbank gesperrt), steht der Planer, auch wenn die Pause nicht gespeichert werden konnte
  const storage = ausfall.storageProblem();
  if (storage) return { paused: true, reason: storage };
  const held = unsavedPauses.get(currentAccountId());
  if (held) return { paused: true, reason: held };
  return getAccountSetting("pause", { paused: false });
}
/** Pausen, die wegen eines Speicherausfalls noch nicht gespeichert werden konnten. Eine Warnung (z. B. Captcha) geht so nie verloren. */
const unsavedPauses = new Map<number, string>();
export function pause(reason: string) {
  try {
    setAccountSetting("pause", { paused: true, reason, at: new Date().toISOString() });
  } catch (err) {
    if (!ausfall.storageKind(err)) throw err;
    unsavedPauses.set(currentAccountId(), reason); // wird gespeichert, sobald es wieder geht
  }
  console.warn(`[Planer] PAUSIERT (Konto ${currentAccountId()}): ${reason}`);
}
export function resume() {
  setAccountSetting("pause", { paused: false });
  unsavedPauses.delete(currentAccountId());
}
/** Speichert liegengebliebene Pausen. Gibt false zurück, wenn der Speicher noch streikt. */
function flushPauses(): boolean {
  for (const [id, reason] of [...unsavedPauses]) {
    try {
      withAccount(id, () => setAccountSetting("pause", { paused: true, reason, at: new Date().toISOString() }));
    } catch (err) {
      if (!noteStorageError(err)) throw err;
      return false;
    }
    unsavedPauses.delete(id);
  }
  return true;
}

/** Welcher Aktionstyp (für Limits) gehört zu einem Schritt? */
export function actionTypeOf(step: Step): ActionType | null {
  switch (step.type) {
    case "visit":
    case "wait_accept": // prüft das Profil, zählt wie ein Besuch
      return "visit";
    case "follow":
    case "like":
    case "endorse":
      return step.type;
    case "invite":
      return "invite";
    case "message":
      return "message";
    case "email":
      return "email";
    default:
      return null;
  }
}

/** Die Inbox darf den Planer nie aufhalten. */
function recordSafely(fn: () => void) {
  try {
    fn();
  } catch (err) {
    console.error("[Inbox]", (err as Error).message);
  }
}

function fullName(c: Contact) {
  return `${c.first_name} ${c.last_name}`.trim();
}

function advance(e: Enrollment, steps: Step[], detail?: string) {
  const next = e.step_index + 1;
  if (next >= steps.length) {
    db.prepare("UPDATE enrollments SET state='done', step_index=?, last_error=? WHERE id=?").run(
      next, detail ?? null, e.id);
    return;
  }
  const nextStep = steps[next];
  const runAt = nextStep.type === "wait" ? new Date(Date.now() + nextStep.days * DAY) : new Date();
  db.prepare(
    "UPDATE enrollments SET step_index=?, step_started_at=datetime('now'), next_run_at=?, attempts=0, last_error=NULL WHERE id=?",
  ).run(next, toSqlUtc(runAt), e.id);
}

function later(e: Enrollment, minutes: number, detail?: string) {
  db.prepare("UPDATE enrollments SET next_run_at=?, last_error=? WHERE id=?").run(
    toSqlUtc(new Date(Date.now() + minutes * 60_000)), detail ?? null, e.id);
}

/** Antwort erhalten: der Kontakt wird in ALLEN Kampagnen gestoppt, nie wieder angeschrieben. */
function stopEverywhere(contactId: number, detail: string) {
  db.prepare("UPDATE contacts SET replied_at = datetime('now') WHERE id = ? AND replied_at = ''").run(contactId);
  db.prepare("UPDATE enrollments SET state = 'replied', last_error = ? WHERE contact_id = ? AND state = 'active'")
    .run(detail, contactId);
}

/** Merkt sich am Kontakt, ob die Einladung offen ist oder angenommen wurde (Grundlage für Zähler und Rückzug). */
function recordConnection(step: Step, c: Contact, r: StepResult) {
  if (step.type === "invite") {
    if (r.detail?.includes("vernetzt")) {
      db.prepare("UPDATE contacts SET connection = 'connected' WHERE id = ?").run(c.id);
    } else {
      db.prepare("UPDATE contacts SET connection = 'pending', invited_at = CASE WHEN invited_at = '' THEN ? ELSE invited_at END WHERE id = ?")
        .run(toSqlUtc(new Date()), c.id);
    }
  } else if (step.type === "wait_accept" && r.detail === "Einladung angenommen") {
    db.prepare("UPDATE contacts SET connection = 'connected', connected_at = ? WHERE id = ?").run(toSqlUtc(new Date()), c.id);
  }
}

function setState(e: Enrollment, state: string, detail?: string) {
  db.prepare("UPDATE enrollments SET state=?, last_error=? WHERE id=?").run(state, detail ?? null, e.id);
}

async function runStep(e: Enrollment, step: Step, c: Contact, steps: Step[]): Promise<StepResult> {
  // Vorgeschichte (z. B. aus Waalaxy): nie doppelt ansprechen
  const blocked = listBlockReason(c);
  if (blocked) return { kind: "skip", detail: `Gesperrt: ${blocked}` };
  if (c.status === "not_interested") return { kind: "skip", detail: "Hat kein Interesse. Der Kontakt wird übersprungen." };
  if (c.replied_at && (step.type === "message" || step.type === "email")) return { kind: "replied", detail: "Hat früher schon geantwortet" };
  if (step.type === "invite" && (c.connection === "connected" || c.connection === "pending")) {
    return { kind: "done", detail: c.connection === "connected" ? "Schon verbunden" : "Einladung schon offen", counts: false };
  }
  if (step.type === "invite" && c.connection === "withdrawn") {
    return { kind: "skip", detail: "Einladung wurde zurückgezogen, keine zweite Einladung" };
  }
  // Nie doppelt anschreiben: wurde der Kontakt über diesen Kanal schon in einer anderen Kampagne angeschrieben?
  const again = step.type === "message" && step.again === true;
  // Wiederaktivierung (again): ältere Nachrichten aus anderen Kampagnen zählen nicht, frische (letzte 14 Tage) schon
  if ((step.type === "message" || step.type === "email") &&
      db.prepare(`SELECT 1 FROM actions WHERE contact_id = ? AND type = ? AND ok = 1 AND campaign_id IS NOT NULL AND campaign_id != ?
                  ${again ? "AND at >= datetime('now', '-14 days')" : ""} LIMIT 1`)
        .get(c.id, step.type, e.campaign_id)) {
    return { kind: "skip", detail: "Schon in einer anderen Kampagne angeschrieben" };
  }
  if (step.type === "message" && c.messaged_at && !again) return { kind: "skip", detail: "Schon angeschrieben" };
  // Wiederholungen der neuen Aktionen sind sinnlos: einmal je Kontakt reicht
  if ((step.type === "follow" || step.type === "like" || step.type === "endorse") &&
      db.prepare("SELECT 1 FROM actions WHERE contact_id = ? AND type = ? AND ok = 1 LIMIT 1").get(c.id, step.type)) {
    return { kind: "done", detail: "Schon erledigt", counts: false };
  }
  if (step.type === "end") return { kind: "jump", toIndex: steps.length, detail: "Ende der Sequenz", counts: false };
  // Bedingung: braucht kein LinkedIn und keine Pause
  if (step.type === "if") {
    const yes = evalCondition(step.cond, c);
    const to = targetIndex(yes ? step.then : step.else, e.step_index, steps.length);
    return { kind: "jump", toIndex: to, detail: `${COND_TEXT[step.cond]}: ${yes ? "ja" : "nein"}`, counts: false };
  }
  // A/B-Test: die Variante steht pro Kontakt fest
  const variant = hasVariants(step) ? assignVariant(e) : undefined;
  const needsLinkedIn = ["visit", "invite", "wait_accept", "message", "follow", "like", "endorse"].includes(step.type);
  if (needsLinkedIn && !c.linkedin_url) {
    // Multichannel: ohne LinkedIn-Profil direkt zum nächsten E-Mail-Schritt
    const emailIdx = steps.findIndex((s, i) => i > e.step_index && s.type === "email");
    if (emailIdx > 0 && c.email) {
      return { kind: "jump", toIndex: emailIdx, detail: "Es fehlt der LinkedIn-Profil-Link, deshalb geht es per E-Mail weiter.", counts: false };
    }
    return { kind: "skip", detail: "Es fehlt der LinkedIn-Profil-Link. Bitte ergänze ihn unter Kontakte." };
  }

  switch (step.type) {
    case "wait":
      return { kind: "done" };
    case "follow":
      return li.followProfile(c.linkedin_url!);
    case "like":
      return li.likeLatestPost(c.linkedin_url!);
    case "endorse":
      return li.endorseSkill(c.linkedin_url!);
    case "visit":
      return li.visitProfile(c.linkedin_url!);
    case "invite": {
      const note = pick(variant, step.note, step.noteB);
      const withNote = !!note && noteAllowed();
      const r = await li.sendInvite(c.linkedin_url!, withNote ? render(note!, c) : undefined);
      // Für den Notiz-Zähler festhalten, ob wirklich eine Notiz mitging
      if (r.kind === "done" && r.counts !== false && !r.detail) r.detail = withNote ? "mit Notiz" : "ohne Notiz";
      return r;
    }
    case "wait_accept": {
      const r = await li.isConnected(c.linkedin_url!);
      if (r.kind !== "done") return r;
      if (r.connected) return { kind: "done", detail: "Einladung angenommen" };
      // Folgt eine Bedingung, entscheidet sie, wie es bei Nichtannahme weitergeht
      const ifNext = steps[e.step_index + 1]?.type === "if";
      if (c.connection === "withdrawn") {
        if (ifNext) return { kind: "done", detail: "Einladung zurückgezogen, Bedingung entscheidet", counts: true };
        const emailIdx = steps.findIndex((s, i) => i > e.step_index && s.type === "email");
        if (emailIdx > 0 && c.email) return { kind: "jump", toIndex: emailIdx, detail: "Einladung zurückgezogen, weiter per E-Mail" };
        return { kind: "skip", detail: "Einladung nach Frist zurückgezogen", counts: true };
      }
      const maxDays = step.maxDays || 14;
      const started = new Date(e.step_started_at.replace(" ", "T") + "Z").getTime();
      if (Date.now() - started > maxDays * DAY) {
        if (ifNext) return { kind: "done", detail: `Nicht angenommen nach ${maxDays} Tagen, Bedingung entscheidet`, counts: true };
        // Multichannel: Wenn später ein E-Mail-Schritt kommt, dorthin springen statt abzubrechen.
        const emailIdx = steps.findIndex((s, i) => i > e.step_index && s.type === "email");
        if (emailIdx > 0 && c.email) {
          return { kind: "jump", toIndex: emailIdx, detail: `Nicht angenommen nach ${maxDays} Tagen, weiter per E-Mail` };
        }
        return { kind: "skip", detail: `Einladung nach ${maxDays} Tagen nicht angenommen`, counts: true };
      }
      // einmal am Tag erneut prüfen, mit etwas Streuung
      return { kind: "retry_later", minutes: 20 * 60 + Math.random() * 6 * 60, detail: "wartet auf Annahme", counts: true };
    }
    case "message": {
      // Wurde schon eine Nachricht geschickt? Dann vorher prüfen, ob eine Antwort kam.
      const sentBefore = again || steps.slice(0, e.step_index).some((s) => s.type === "message");
      if (sentBefore && (await li.hasReplied(fullName(c), getAccountSetting("linkedinName", "")))) {
        return { kind: "replied", detail: "Antwort auf LinkedIn erhalten" };
      }
      const text = render(pick(variant, step.text, step.textB), c);
      const r = await li.sendMessage(c.linkedin_url!, text, fullName(c));
      if (r.kind === "done") recordSafely(() => inboxHooks.recordCampaignLinkedIn(c, text));
      return r;
    }
    case "email": {
      if (!c.email) return { kind: "skip", detail: "Es fehlt die E-Mail-Adresse. Bitte ergänze sie unter Kontakte." };
      // Kam vorher schon eine LinkedIn-Nachricht? Dann erst prüfen, ob dort geantwortet wurde.
      const messagedBefore = steps.slice(0, e.step_index).some((s) => s.type === "message");
      if (messagedBefore && c.linkedin_url && (await li.hasReplied(fullName(c), getAccountSetting("linkedinName", "")))) {
        return { kind: "replied", detail: "Antwort auf LinkedIn erhalten" };
      }
      const subject = render(pick(variant, step.subject, step.subjectB), c);
      const text = render(pick(variant, step.text, step.textB), c);
      const r = await mail.sendEmail(c.email, subject, text);
      if (r.kind === "done") recordSafely(() => inboxHooks.recordCampaignEmail(c, subject, text));
      return r;
    }
  }
}

/**
 * Sucht die nächste fällige Aktion, deren Limit noch nicht erreicht ist.
 * Seitenweise, damit tausende fällige Besuche, die gerade am Tageslimit hängen, eine E-Mail-Kampagne dahinter nicht aufhalten.
 */
function nextDue(): { e: Enrollment; step: Step; steps: Step[]; c: Contact; campaignId: number } | null {
  const cfg = getLimits();
  const blockedCache = new Map<ActionType, string | null>();
  const blocked = (t: ActionType) => (blockedCache.has(t) ? blockedCache.get(t)! : (blockedCache.set(t, blockReason(t)), blockedCache.get(t)!));
  const canCache = new Map<ActionType, boolean>();
  const can = (t: ActionType) => (canCache.has(t) ? canCache.get(t)! : (canCache.set(t, canDo(t, cfg)), canCache.get(t)!));
  const stepsCache = new Map<number, Step[]>();
  const page = db.prepare(
    `SELECT e.*, k.steps_json FROM enrollments e
     JOIN campaigns k ON k.id = e.campaign_id
     WHERE e.state = 'active' AND k.active = 1 AND k.account_id = ? AND e.next_run_at <= datetime('now')
       AND (e.next_run_at > ? OR (e.next_run_at = ? AND e.id > ?))
     ORDER BY e.next_run_at, e.id LIMIT 200`,
  );
  let afterAt = "";
  let afterId = 0;
  for (let scanned = 0; scanned < 20_000; ) {
    const rows = page.all(currentAccountId(), afterAt, afterAt, afterId) as unknown as (Enrollment & { steps_json: string })[];
    if (!rows.length) return null;
    for (const row of rows) {
      scanned++;
      afterAt = row.next_run_at;
      afterId = row.id;
      let steps = stepsCache.get(row.campaign_id);
      if (!steps) stepsCache.set(row.campaign_id, (steps = JSON.parse(row.steps_json) as Step[]));
      const step = steps[row.step_index];
      if (!step) {
        setState(row, "done");
        continue;
      }
      const t = actionTypeOf(step);
      if (t && !can(t)) continue;
      // LinkedIn hat diese Stelle umgebaut: der Schritt wartet, bis der Bot angepasst ist (Grund steht auf der Übersicht)
      if (t && blocked(t)) continue;
      const c = db.prepare("SELECT * FROM contacts WHERE id = ?").get(row.contact_id) as unknown as Contact;
      return { e: row, step, steps, c, campaignId: row.campaign_id };
    }
    if (rows.length < 200) return null;
  }
  return null;
}

/** Nicht erreichte Einladungen: erst später wieder probieren (ohne Zählung). */
const withdrawSkipped = new Map<number, number>();
const WITHDRAW_RETRY_MS = 6 * 3600_000;

export function resetWithdrawSkips(): void { withdrawSkipped.clear(); }

/** Zieht höchstens eine alte, offene Einladung zurück. true, wenn etwas getan wurde. */
async function withdrawOne(): Promise<boolean> {
  if (blockReason("withdraw")) return false;
  if (withdrawnToday() >= getProtection().withdrawPerDay) return false;
  const now = Date.now();
  const c = withdrawCandidates().find((k) => (withdrawSkipped.get(k.id) ?? 0) <= now);
  if (!c) return false;
  let r: StepResult;
  try {
    r = await li.withdrawInvite(c.linkedin_url!, fullName(c));
  } catch (err) {
    r = { kind: "fail", detail: (err as Error).message };
  }
  if (r.kind === "pause") {
    pause(r.detail);
    return true;
  }
  if (r.kind === "skip") {
    withdrawSkipped.set(c.id, now + WITHDRAW_RETRY_MS);
    return false;
  }
  if (r.kind === "done" && r.detail === li.WITHDRAW_GONE) {
    // Am Listenende nicht gefunden: nicht mehr offen, aber nicht als zurückgezogen gezählt
    db.prepare("UPDATE contacts SET connection = 'withdrawn' WHERE id = ?").run(c.id);
    logAction("withdraw_gone", true, r.detail, c.id);
  } else if (r.kind === "done") {
    db.prepare("UPDATE contacts SET connection = 'withdrawn' WHERE id = ?").run(c.id);
    logAction("withdraw", true, r.detail ?? "Einladung zurückgezogen", c.id);
  } else {
    logAction("withdraw", false, ("detail" in r && r.detail) || "Zurückziehen fehlgeschlagen", c.id);
    if (r.kind === "fail") recordActionFailure("withdraw", "detail" in r ? r.detail : null);
  }
  return true;
}

/** Führt fn in einem Zug aus: entweder alles wird gespeichert oder nichts (auch nicht bei Absturz oder voller Platte). */
let txDepth = 0;
function inTx<T>(fn: () => T): T {
  const own = txDepth === 0 && !db.isTransaction;
  if (own) db.exec("BEGIN IMMEDIATE");
  txDepth++;
  try {
    const out = fn();
    if (own) db.exec("COMMIT");
    return out;
  } catch (err) {
    if (own) { try { db.exec("ROLLBACK"); } catch { /* war schon zurückgerollt */ } }
    throw err;
  } finally {
    txDepth--;
  }
}

/**
 * Merkt sich vor jeder Aktion, die etwas nach außen schickt, welcher Eintrag gerade dran ist.
 * Bricht der Rechner dabei ab (Absturz, Akku leer), steht der Vermerk beim Neustart noch da:
 * dann ist unklar, ob die Nachricht noch rausging. Lieber einmal nachsehen lassen als doppelt senden.
 */
const INFLIGHT = "inflight";
const SENDING: StepType[] = ["invite", "message", "email"];
type StepType = Step["type"];
export function recoverInflight(): boolean {
  const f = getSetting<{ enrollmentId: number; stepIndex: number } | null>(INFLIGHT, null);
  if (!f) return false;
  return inTx(() => {
    setSetting(INFLIGHT, null);
    const e = db.prepare("SELECT * FROM enrollments WHERE id = ?").get(f.enrollmentId) as unknown as Enrollment | undefined;
    if (!e || e.state !== "active" || e.step_index !== f.stepIndex) return false;
    setState(e, "failed", "Unklar, ob dieser Schritt vor dem Neustart noch gesendet wurde. Bitte im Verlauf nachsehen, es wurde nichts doppelt gesendet.");
    // Zur Sicherheit für das Tageslimit mitzählen: lieber einmal zu früh bremsen als über das Limit gehen
    const steps = JSON.parse((db.prepare("SELECT steps_json FROM campaigns WHERE id = ?").get(e.campaign_id) as { steps_json: string } | undefined)?.steps_json ?? "[]") as Step[];
    const type = steps[f.stepIndex] ? actionTypeOf(steps[f.stepIndex]) : null;
    if (type) {
      const acc = (db.prepare("SELECT account_id FROM campaigns WHERE id = ?").get(e.campaign_id) as { account_id: number } | undefined)?.account_id ?? 1;
      // Ohne Kontakt und Kampagne: zählt nur für das Limit. Ging der Absturz vor dem Senden los, darf der Kontakt in anderen Kampagnen nicht als „schon angeschrieben“ gelten.
      withAccount(acc, () => logAction(type, true, "Unklar, ob gesendet (zählt zur Sicherheit für das Limit)"));
    }
    console.warn(`[Planer] Eintrag ${e.id}: Unterbrechung während des Sendens, zur Sicherheit angehalten`);
    return true;
  });
}
/** Nach dem Start muss erst nachgesehen werden, ob beim letzten Mal etwas mitten im Senden stehen blieb. */
let needsRecovery = false;

/** Führt höchstens eine Aktion aus. Gibt true zurück, wenn etwas getan wurde. */
/** true, wenn der letzte Durchlauf nur einen kostenlosen Schritt (Bedingung, Ende, Warten) erledigt hat. */
let freeStep = false;
/** Für den Zeitraffer-Test: war der letzte Durchlauf ein kostenloser Schritt? */
export const lastTickWasFree = (): boolean => freeStep;

/** Wie lange ein einzelner Schritt höchstens dauern darf (Einstellung nur für Tests). */
const stepTimeoutMs = (): number => Number(process.env.STEP_TIMEOUT_MS) || 5 * 60_000;
/** Pause zwischen zwei Versuchen, ein Ergebnis zu speichern, wenn die Datenbank kurz gesperrt ist. */
const retryMs = (): number => Number(process.env.DB_RETRY_MS) || 150;

interface Pending { accountId: number; e: Enrollment; step: Step; steps: Step[]; c: Contact; campaignId: number; t: ActionType | null; r: StepResult; after?: string }
/**
 * Eine Aktion ist nach außen gegangen, aber das Ergebnis ließ sich nicht speichern (Platte voll, Datenbank gesperrt).
 * Der Planer steht dann still und versucht nur noch, genau dieses Ergebnis zu speichern. So wird nie dasselbe noch einmal gesendet.
 */
let pending: Pending | null = null;

/** Bucht das Ergebnis in einem Zug: entweder alles oder nichts (nie halb gespeichert, auch nicht bei Absturz). */
function settle(p: Pending): boolean {
  return inTx(() => {
    const out = handleResult(p.e, p.step, p.steps, p.c, p.campaignId, p.t, p.r);
    if (p.after) pause(p.after);
    return out;
  });
}

/** Merkt sich einen Speicher-Fehler. Gibt false zurück, wenn es ein anderer Fehler ist (der dann weitergereicht wird). */
function noteStorageError(err: unknown): boolean {
  const kind = ausfall.storageKind(err);
  if (!kind) return false;
  ausfall.noteStorage(kind);
  console.warn(`[Planer] Speicher: ${(err as Error).message}`);
  return true;
}

function clearInflight(): void {
  try { setSetting(INFLIGHT, null); } catch { /* bleibt stehen: beim Neustart wird zur Sicherheit nachgesehen */ }
}

/** Versucht, ein liegengebliebenes Ergebnis zu speichern. true, wenn der Planer weiterarbeiten darf. */
function trySettlePending(): boolean {
  if (!pending) return true;
  const p = pending;
  try {
    withAccount(p.accountId, () => settle(p));
  } catch (err) {
    if (!noteStorageError(err)) throw err;
    return false;
  }
  pending = null;
  ausfall.clearStorage();
  clearInflight();
  return true;
}

/** Nur für Tests: tut so, als wäre das Programm abgestürzt und neu gestartet worden. */
export function __simulateRestart(): void {
  pending = null;
  ausfall.__reset();
  freeStep = false;
  needsRecovery = true;
  try { recoverInflight(); needsRecovery = false; } catch { /* Datenbank noch gesperrt: tick versucht es weiter */ }
}

export async function tick(): Promise<boolean> {
  freeStep = false;
  if (needsRecovery) {
    try { recoverInflight(); needsRecovery = false; }
    catch (err) { if (!noteStorageError(err)) throw err; return false; }
  }
  if (pending) return trySettlePending(); // nur das liegengebliebene Ergebnis speichern, dann zählt dieser Durchlauf als Aktion
  // Streikte der Speicher vorher: erst prüfen, ob er wieder geht (die Meldung verschwindet dann von selbst)
  if (ausfall.storageProblem()) {
    try { inTx(() => setSetting("storage_probe", new Date().toISOString())); ausfall.clearStorage(); }
    catch (err) { if (!noteStorageError(err)) throw err; return false; }
  }
  if (unsavedPauses.size && !flushPauses()) return false;
  if (isPaused().paused) return false;
  if (!isWorkingTime(getLimits())) return false;
  if (ausfall.offlineHold()) return false;
  let job: ReturnType<typeof nextDue>;
  try {
    job = nextDue();
    // Alte Einladungen zurückziehen: wenn sonst nichts ansteht, oder sofort, wenn das Limit offener Einladungen erreicht ist
    if (!job || openInviteCapReached()) {
      if (await withdrawOne()) return true;
    }
  } catch (err) {
    if (!noteStorageError(err)) throw err;
    return false;
  }
  if (!job) return false;
  const { e, step, steps, c, campaignId } = job;
  const t = actionTypeOf(step);

  let r: StepResult;
  let pauseAfter: string | undefined;
  let timedOut = false;
  const scope: li.StepScope = { aborted: false, started: true };
  const sending = SENDING.includes(step.type);
  // Erst der Vermerk, dann die Aktion: geht der Vermerk nicht (Datenbank gesperrt), wird gar nichts gesendet
  if (sending) {
    try { setSetting(INFLIGHT, { enrollmentId: e.id, stepIndex: e.step_index }); }
    catch (err) { if (!noteStorageError(err)) throw err; return false; }
  }
  try {
    r = await withTimeout(li.runInScope(scope, () => runStep(e, step, c, steps)), stepTimeoutMs(), "Schritt");
  } catch (err) {
    const msg = (err as Error).message;
    if ((err as { timeout?: boolean }).timeout) {
      scope.aborted = true; // wartet er noch auf den Browser, wird er gar nicht mehr gestartet
      timedOut = true; // der Schritt läuft im Hintergrund vielleicht noch: der Vermerk bleibt stehen, bis der Neustart nachgesehen hat
      // Hängt eine Antwort (Postfach, Browser), ist unklar, ob etwas rausging: nicht wiederholen, anhalten, melden
      const who = step.type === "email" ? "Das Postfach" : "LinkedIn";
      pauseAfter = `${who} hat nicht rechtzeitig geantwortet. Der Bot hat zur Sicherheit angehalten. Prüfe die Internetverbindung und starte ihn dann wieder.`;
      if (!scope.started && step.type !== "email") {
        // Der Schritt hat den Browser nie bekommen (andere Aufgabe hielt ihn): es ging nichts raus, später noch einmal versuchen
        pauseAfter = undefined;
        timedOut = false;
        r = { kind: "retry_later", minutes: 10, detail: "LinkedIn war lange mit anderem beschäftigt.", silent: true };
      } else r = sending
        ? { kind: "fail", unsure: true, detail: `Unklar, ob dieser Schritt noch gesendet wurde, weil ${who === "LinkedIn" ? "LinkedIn" : "das Postfach"} nicht rechtzeitig geantwortet hat. Bitte im Verlauf nachsehen, es wurde nichts doppelt gesendet.` }
        : { kind: "retry_later", minutes: 30, detail: `${who} hat nicht rechtzeitig geantwortet.`, silent: true };
    } else {
      r = { kind: "fail", detail: msg };
    }
  }
  // Kein Internet: nichts ging raus (die Verbindung kam gar nicht zustande), also weder Fehlversuch noch Fehlerprotokoll
  // Bei LinkedIn-Nachrichten und -Einladungen nur, wenn schon das Öffnen der Seite scheiterte (danach wäre unklar, ob etwas rausging)
  const preSend = !(step.type === "message" || step.type === "invite") || /page\.goto/.test(r.detail ?? "");
  if ((r.kind === "fail" || r.kind === "retry_later") && !r.unsure && preSend && ausfall.isNetworkError(r.detail)) {
    const { minutes, first } = ausfall.noteOffline();
    if (first) { try { recordActionFailure(t ?? step.type, r.detail); } catch { /* Meldung ist nur eine Zugabe */ } }
    r = { kind: "retry_later", minutes, detail: "Keine Internetverbindung, der Bot probiert es von selbst wieder.", silent: true };
  } else if (t && r.kind === "done" && r.counts !== false) {
    ausfall.noteOnline(); // egal wie der Schritt ausging: es kam eine Antwort aus dem Netz, die Wartezeit beginnt wieder bei vorn
  }

  const p: Pending = { accountId: currentAccountId(), e, step, steps, c, campaignId, t, r, after: pauseAfter };
  for (let i = 0; ; i++) {
    try {
      const out = settle(p);
      ausfall.clearStorage();
      if (sending && !timedOut) clearInflight();
      return out;
    } catch (err) {
      if (!noteStorageError(err)) {
        // Ein Fehler beim Buchen, nachdem vielleicht gesendet wurde: nicht noch einmal senden, den Schritt zur Sicherheit anhalten
        if (!sending) throw err;
        console.error("[Planer] Buchen fehlgeschlagen:", (err as Error).message);
        try { inTx(() => setState(e, "failed", "Unklar, ob dieser Schritt gesendet wurde, weil das Speichern fehlschlug. Bitte im Verlauf nachsehen, es wurde nichts doppelt gesendet.")); } catch { /* bleibt aktiv, der Vermerk fängt es beim Neustart ab */ }
        return false;
      }
      if (i >= 2) break;
      await sleep(retryMs() * (i + 1)); // kurz gesperrt? Dann gleich noch einmal, bevor der Planer anhält
    }
  }
  // Gesendet, aber nicht gespeichert: das Ergebnis bleibt im Speicher und wird nachgeholt, sobald es geht
  pending = p;
  return false;
}

function handleResult(e: Enrollment, step: Step, steps: Step[], c: Contact, campaignId: number, t: ActionType | null, r: StepResult): boolean {
  // Unklar, ob es gesendet wurde: einmal nachsehen lassen statt es noch einmal zu senden
  if (r.kind === "fail" && r.unsure) {
    // Zählt zur Sicherheit für das Limit mit: es kann ja rausgegangen sein
    if (t) logAction(t, true, r.detail, c.id, campaignId);
    setState(e, "failed", r.detail);
    return true;
  }
  // Gesendet, danach kam eine Warnung: den Schritt als erledigt buchen und dann anhalten (sonst ginge er nach der Pause noch einmal raus)
  if (r.kind === "pause" && r.delivered) {
    if (t) logAction(t, true, r.detail, c.id, campaignId);
    recordConnection(step, c, { kind: "done" });
    advance(e, steps, r.detail);
    pause(r.detail);
    return true;
  }
  if (r.kind === "replied") {
    stopEverywhere(c.id, r.detail);
    logAction("reply_detected", true, r.detail, c.id, campaignId);
    return true;
  }

  // Nur echte Aktionen zählen für die Limits
  if (t && step.type !== "wait" && !r.silent) {
    const counted = r.counts ?? (r.kind === "done" || r.kind === "jump");
    logAction(t, counted, r.detail ?? step.type, c.id, campaignId);
    if (r.kind === "fail") recordActionFailure(t, r.detail);
  }

  if (r.kind === "done") recordConnection(step, c, r);

  switch (r.kind) {
    case "done":
      advance(e, steps, r.detail);
      break;
    case "jump":
      advance({ ...e, step_index: r.toIndex - 1 }, steps, r.detail);
      break;
    case "retry_later":
      later(e, r.minutes, r.detail);
      break;
    case "skip":
      setState(e, "skipped", r.detail);
      break;
    case "fail": {
      const attempts = e.attempts + 1;
      if (attempts >= 3) setState(e, "failed", r.detail);
      else {
        db.prepare("UPDATE enrollments SET attempts=? WHERE id=?").run(attempts, e.id);
        later(e, 120, r.detail);
      }
      break;
    }
    case "pause":
      pause(r.detail);
      later(e, 60, r.detail);
      break;
  }
  freeStep = step.type === "wait" || step.type === "if" || step.type === "end";
  return !freeStep;
}

/** Prüft das IONOS-Postfach auf Antworten und stoppt die betroffenen Sequenzen. */
export async function checkEmailReplies(): Promise<number> {
  if (loadAccounts().length === 0) return 0;
  const last = getSetting<string | null>("lastImapCheck", null);
  const since = last ? new Date(last) : new Date(Date.now() - 14 * DAY);
  const senders = await mail.fetchRepliesSince(since);
  setSetting("lastImapCheck", new Date().toISOString());
  let n = 0;
  for (const addr of senders) {
    const res = db
      .prepare(
        `UPDATE enrollments SET state = CASE WHEN EXISTS (SELECT 1 FROM unsubscribes u WHERE u.email = ?) THEN 'unsubscribed' ELSE 'replied' END,
           last_error = 'Antwort per E-Mail'
         WHERE state = 'active' AND contact_id IN (SELECT id FROM contacts WHERE lower(email) = ?)`,
      )
      .run(addr, addr);
    n += Number(res.changes);
    db.prepare("UPDATE contacts SET replied_at = datetime('now') WHERE lower(email) = ? AND replied_at = ''").run(addr);
  }
  return n;
}

let running = false;
let beatAt = 0;
/** Lebenszeichen des Planers für den Wächter. */
export function loopInfo() {
  return { running, beatAt };
}
/** Die gerade laufende Arbeit (Aktion oder Postfach-Prüfung), damit Beenden darauf warten kann. */
let current: Promise<unknown> | null = null;
function track<T>(p: Promise<T>): Promise<T> {
  current = p;
  return p.finally(() => {
    if (current === p) current = null;
  });
}

/** Läuft gerade eine Aktion? Dann wartet das Windows-Programm mit dem Update. */
export const loopBusy = (): boolean => current !== null;

export async function startLoop(): Promise<void> {
  if (running) return;
  running = true;
  beatAt = Date.now();
  let lastImap = 0;
  let imapRunning = false;
  // Jedes Konto hat seinen eigenen Takt (zufällige Pause nach jeder Aktion, nach den eigenen Limits)
  const nextAt = new Map<number, number>();
  console.log("[Planer] gestartet");
  needsRecovery = true; // gleich im ersten Durchlauf nachsehen, auch wenn die Datenbank gerade gesperrt ist
  while (running) {
    beatAt = Date.now();
    try {
      if (Date.now() - lastImap > 15 * 60_000) {
        lastImap = Date.now();
        // Nach dem Ruhezustand kann eine Postfach-Verbindung tot sein: nie länger als 5 Minuten warten
        // Läuft die alte Abfrage noch, startet keine zweite (sonst würden Antworten doppelt verarbeitet)
        if (!imapRunning) {
          imapRunning = true;
          const work = checkEmailReplies().finally(() => { imapRunning = false; });
          const n = await track(withTimeout(work, 5 * 60_000, "Postfach")).catch((err) => {
            console.error("[IMAP]", (err as Error).message);
            return 0;
          });
          if (n) console.log(`[IMAP] ${n} Antwort(en) erkannt`);
        }
      }
      if (!running) break;
      const accounts = (db.prepare("SELECT id FROM accounts WHERE active = 1 ORDER BY id").all() as { id: number }[]).map((a) => a.id);
      for (const id of accounts) {
        if (!running) break;
        if ((nextAt.get(id) ?? 0) > Date.now()) continue;
        const out = await track(withAccount(id, async () => {
          const did = await tick();
          // Bedingungen und Enden sind kostenlos: gleich den nächsten Kontakt prüfen, statt eine Minute zu warten
          return { wait: did ? randomDelayMs(getLimits()) : freeStep ? 200 : 60_000, did };
        })).catch((err) => {
          console.error(`[Planer] Konto ${id}:`, err);
          return { wait: 60_000, did: false };
        });
        nextAt.set(id, Date.now() + out.wait);
        // Eine Aktion nach der anderen, damit nie zwei Konten gleichzeitig im Browser arbeiten
        if (out.did) break;
      }
      const soonest = Math.min(...accounts.map((id) => nextAt.get(id) ?? 0), Date.now() + 60_000);
      await sleep(Math.min(60_000, Math.max(200, soonest - Date.now())));
    } catch (err) {
      console.error("[Planer]", err);
      await sleep(60_000);
    }
  }
}

/**
 * Hält den Planer an. Mit waitMs wird zusätzlich gewartet, bis die laufende Aktion fertig
 * und gespeichert ist (höchstens waitMs), damit beim Beenden nichts doppelt gesendet wird.
 */
export async function stopLoop(waitMs = 0): Promise<void> {
  running = false;
  const p = current;
  if (p && waitMs > 0) await Promise.race([p.catch(() => {}), sleep(waitMs)]);
}
