/**
 * Selektoren-Wächter: prüft täglich, nur lesend am eigenen Konto, ob die Stellen auf LinkedIn noch da sind,
 * die der Bot braucht (Senden, Einladen, Zurückziehen, Reaktionen, Posteingang).
 * Fehlt etwas, das da sein müsste, wird nur die betroffene Aktion angehalten und in Klartext erklärt.
 * Es wird nichts geklickt, getippt oder gesendet, nur geladen, überfahren und gezählt.
 */
import express from "express";
import type { Page } from "playwright";
import { db, getAccountSetting, setAccountSetting } from "./db.ts";
import { currentAccountId, withAccount } from "./scope.ts";
import { isPaused, pause } from "./engine.ts";
import { isWorkingTime, getLimits } from "./limits.ts";
import { pushNotification } from "./notify.ts";
import { sendPush } from "./push.ts";
import type { ActionType } from "./types.ts";
import { klartext } from "./texte.ts";

/** Was angehalten werden kann: die Aktionen des Planers plus Zurückziehen und der Inbox-Abruf. */
export type Guarded = ActionType | "withdraw" | "inbox";
type PageKind = "inbox" | "thread" | "sent" | "profile";

interface Probe {
  id: string;
  /** Name in Klartext, so wie ihn Sascha auf LinkedIn kennt */
  label: string;
  page: PageKind;
  /** Was durch einen Ausfall angehalten wird */
  actions: Guarded[];
  /** Ohne diese Stelle gibt es nichts zu prüfen (z. B. keine Unterhaltung). Dann: „nicht prüfbar“, kein Fehler. */
  when: string;
  /** Mindestens eine dieser Stellen muss greifen (Playwright-Selektoren) */
  need: string[];
  /** Vorher mit der Maus überfahren (zeigt Knöpfe, die nur beim Überfahren erscheinen) */
  hover?: string;
}

// Die Selektoren entsprechen denen in linkedin.ts. Ändert sich dort etwas, hier mit ändern.
export const PROBES: Probe[] = [
  { id: "inbox-list", label: "Liste der Unterhaltungen", page: "inbox", actions: ["inbox"],
    when: 'a[href*="/messaging/thread/"]', need: ["li.msg-conversation-listitem, li[class*=conversation]"] },
  { id: "thread-messages", label: "Nachrichtenverlauf", page: "thread", actions: ["inbox"],
    when: "main", need: [".msg-s-message-list", ".msg-s-message-list-container"] },
  { id: "message-box", label: "Nachrichtenfeld", page: "thread", actions: ["message"],
    when: ".msg-s-message-list, .msg-s-message-list-container",
    need: ["main form.msg-form div[role=textbox][contenteditable=true]", "main .msg-form div[role=textbox][contenteditable=true]"] },
  // Bewusst keine Prüfung des Senden-Knopfs: Wer „Mit Eingabetaste senden“ nutzt, hat auf LinkedIn gar keinen. Das Senden selbst erkennt beides (submitTypedMessage).
  { id: "reaction", label: "Reaktionen auf Nachrichten", page: "thread", actions: ["react"],
    when: "li.msg-s-message-list__event, .msg-s-message-list li",
    hover: "li.msg-s-message-list__event, .msg-s-message-list li",
    need: [`button[class*="reaction-trigger"]`, `button[class*="reaction"][class*="button"]`, `[class*="reaction"]`] },
  { id: "withdraw-button", label: "Zurückziehen-Knopf bei gesendeten Einladungen", page: "sent", actions: ["withdraw"],
    when: 'div[role=listitem] a[href*="/in/"], li a[href*="/in/"]',
    need: [`[aria-label*="zurückziehen" i]`, `[aria-label*="withdraw" i]`, "role=button[name=/zurückziehen|withdraw/i]", "role=link[name=/zurückziehen|withdraw/i]"] },
  // Fremde Profile werden nie angefasst: geprüft wird nur, dass die eigene Profilseite noch so aufgebaut ist. Den Vernetzen-Knopf bei anderen sieht dieser Test nicht.
  { id: "profile-card", label: "Profilseite (Besuche)", page: "profile", actions: ["visit"],
    when: "h1", need: ["main section button", "main section a[role=button]"] },
];

const URLS: Record<Exclude<PageKind, "thread">, string> = {
  inbox: "https://www.linkedin.com/messaging/",
  sent: "https://www.linkedin.com/mynetwork/invitation-manager/sent/",
  profile: "https://www.linkedin.com/in/me/",
};

export type CheckStatus = "ok" | "broken" | "unknown";
export interface CheckResult { id: string; label: string; status: CheckStatus; detail?: string }
interface Stored { at: string; /** letzter Versuch, auch wenn er scheiterte (damit nicht alle 30 Minuten neu geladen wird) */ tried?: string; checks: CheckResult[]; note?: string; ignore: string[] }

const known = (id: string) => PROBES.some((p) => p.id === id);
// Alte Ergebnisse zu Prüfstellen, die es nicht mehr gibt (z. B. der frühere Senden-Knopf-Test), halten nichts mehr an
const stored = (): Stored => {
  const s = { at: "", checks: [], ignore: [], ...getAccountSetting<Partial<Stored>>("watchdog", {}) } as Stored;
  return { ...s, checks: s.checks.filter((c) => known(c.id)), ignore: s.ignore.filter(known) };
};

/** Prüft die Stellen einer geladenen Seite. Zählt nur, öffnet und klickt nichts. */
export async function probePage(page: Page, kind: PageKind): Promise<CheckResult[]> {
  const out: CheckResult[] = [];
  for (const p of PROBES.filter((x) => x.page === kind)) {
    const base = { id: p.id, label: p.label };
    try {
      const present = await page.locator(p.when).count();
      if (!present) { out.push({ ...base, status: "unknown", detail: "Nichts zum Prüfen da (z. B. keine Unterhaltung oder Einladung)" }); continue; }
      if (p.hover) await page.locator(p.hover).first().hover({ timeout: 2000 }).catch(() => {});
      let found = 0;
      for (const sel of p.need) if (await page.locator(sel).count()) { found = 1; break; }
      out.push(found ? { ...base, status: "ok" } : { ...base, status: "broken", detail: "Die Stelle ist auf der Seite nicht mehr zu finden" });
    } catch (e) {
      out.push({ ...base, status: "unknown", detail: "Das ließ sich gerade nicht prüfen. Bitte versuche es später noch einmal." });
    }
  }
  return out;
}

/** Wie eine Seite geöffnet wird: Anmeldeprüfung und Warnungen von LinkedIn sind Sache des Aufrufers (wirft dann). */
/** Meldung, mit der ein Selbsttest abbricht, weil eine direkte Antwort wartet (kein Fehler, keine Pause). */
export const YIELD = "__platz-machen";

export type Go = (url: string) => Promise<Page>;

/** Läuft alle Seiten durch. Ein Fehlalarm wird durch Wiederholungen nach kurzer Pause abgefangen. */
export async function runChecks(go: Go, settleMs = 3000): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  const visit = async (kind: PageKind, url: string) => {
    const page = await go(url);
    let r = await probePage(page, kind);
    // LinkedIn baut Seiten oft langsam auf: bis zu zweimal mit Pause nachsehen, bevor etwas als umgebaut gilt
    for (let i = 0; i < 2 && r.some((x) => x.status === "broken"); i++) {
      await page.waitForTimeout(settleMs);
      r = await probePage(page, kind);
    }
    results.push(...r);
    return page;
  };
  const inbox = await visit("inbox", URLS.inbox);
  // Nur eine schon gelesene Unterhaltung öffnen: sonst würde LinkedIn eine ungelesene Nachricht unbemerkt als gelesen markieren
  const href = await inbox.locator("li.msg-conversation-listitem, li[class*=conversation]").evaluateAll((items) => {
    for (const it of items) {
      const a = it.querySelector('a[href*="/messaging/thread/"]') as HTMLAnchorElement | null;
      const unread = !!it.querySelector("[class*=unread], [class*=notification-badge--show]") || /unread|ungelesen/i.test((it as HTMLElement).innerText ?? "");
      if (a && !unread) return a.getAttribute("href");
    }
    return null;
  }).catch(() => null);
  if (href) await visit("thread", new URL(href, "https://www.linkedin.com").toString());
  else for (const p of PROBES.filter((x) => x.page === "thread")) results.push({ id: p.id, label: p.label, status: "unknown", detail: "Keine gelesene Unterhaltung zum Prüfen" });
  await visit("sent", URLS.sent);
  await visit("profile", URLS.profile);
  return results;
}

/** Speichert das Ergebnis und meldet neue Ausfälle (einmal, nicht jeden Tag neu). */
export function saveResults(checks: CheckResult[], now = new Date()): { newlyBroken: CheckResult[] } {
  const before = stored();
  const wasBroken = new Set(before.checks.filter((c) => c.status === "broken").map((c) => c.id));
  // Eine leere oder nicht ladende Seite heißt nicht, dass LinkedIn repariert wurde: Sperre bleibt, bis die Stelle wieder gesehen wird
  const merged = checks.map((c) => (c.status === "unknown" && wasBroken.has(c.id) ? { ...before.checks.find((b) => b.id === c.id)!, detail: "Gestern umgebaut, heute nicht prüfbar. Die Sperre bleibt." } : c));
  setAccountSetting("watchdog", { ...before, at: now.toISOString(), checks: merged, ignore: before.ignore });
  return { newlyBroken: merged.filter((c) => c.status === "broken" && !wasBroken.has(c.id)) };
}

const ACTION_TEXT: Record<Guarded, string> = {
  visit: "Profilbesuche", invite: "Einladungen", follow: "Folgen", like: "Beiträge liken", endorse: "Fähigkeiten bestätigen",
  message: "LinkedIn-Nachrichten senden", react: "Reaktionen auf Nachrichten", withdraw: "Einladungen zurückziehen",
  inbox: "Abruf der LinkedIn-Nachrichten", email: "E-Mails",
};

/** Alle Ausfälle, die gerade etwas anhalten (ohne die, die Sascha freigegeben hat). */
export function brokenChecks(): CheckResult[] {
  const s = stored();
  return s.checks.filter((c) => c.status === "broken" && !s.ignore.includes(c.id));
}

/** Satz in Klartext, warum diese Aktion angehalten ist, oder null. */
export function blockReason(action: Guarded): string | null {
  const hit = brokenChecks().find((c) => PROBES.find((p) => p.id === c.id)?.actions.includes(action));
  if (!hit) return null;
  return `LinkedIn hat „${hit.label}“ umgebaut. ${ACTION_TEXT[action]} ist zum Schutz deines Kontos angehalten, bis der Bot angepasst ist.`;
}

/** Eine Zeile je angehaltener Funktion, für die Übersicht. */
export function guardNotes(): string[] {
  return brokenChecks().map((c) => {
    const acts = PROBES.find((p) => p.id === c.id)!.actions.map((a) => ACTION_TEXT[a]).join(", ");
    return `LinkedIn hat „${c.label}“ umgebaut. Angehalten: ${acts}.`;
  });
}

function announce(list: CheckResult[]) {
  const text = list.map((c) => `„${c.label}“`).join(", ");
  const title = "LinkedIn hat sich geändert";
  const body = `${text} lässt sich nicht mehr finden. Die betroffene Aktion ist angehalten, nichts geht schief.`;
  pushNotification({ channel: "system", title, text: body, url: "/settings.html#watchdog" });
  void sendPush({ title, body, url: "/settings.html#watchdog", tag: "watchdog" }).catch(() => {});
}

/** Selbsttest für das aktuelle Konto mit einer Funktion, die LinkedIn-Seiten öffnet (siehe linkedin.ts: withSelfTestPages). */
export async function runSelfTest(withPages: (fn: (go: Go) => Promise<CheckResult[]>) => Promise<CheckResult[] | { danger: string }>): Promise<Stored> {
  setAccountSetting("watchdog", { ...stored(), tried: new Date().toISOString() });
  const before = stored().tried;
  const r = await withPages((go) => runChecks(go));
  if ("danger" in r && r.danger === YIELD) {
    // Eine Antwort von dir wartet: der Test macht Platz und kommt beim nächsten Mal wieder (kein neuer Tag, keine Sperre)
    setAccountSetting("watchdog", { ...stored(), tried: before });
    return stored();
  }
  if ("danger" in r) {
    // Anmeldung oder Warnung von LinkedIn: das ist kein Umbau, also keine Sperre. Wie überall sonst hält der Planer aber an.
    setAccountSetting("watchdog", { ...stored(), note: `Nicht geprüft: ${r.danger}` });
    if (r.danger !== "Testmodus" && !isPaused().paused) pause(r.danger);
    return stored();
  }
  const { newlyBroken } = saveResults(r);
  if (newlyBroken.length) announce(newlyBroken);
  setAccountSetting("watchdog", { ...stored(), note: "" });
  return stored();
}

const DAY = 24 * 3600_000;
const running = new Set<number>();

/** Täglich je angemeldetem Konto, nur zur Arbeitszeit. */
export function startWatchdog(
  withPages: (fn: (go: Go) => Promise<CheckResult[]>) => Promise<CheckResult[] | { danger: string }>,
  loggedIn: () => Promise<boolean | null>,
): void {
  const tick = async () => {
    const ids = (db.prepare("SELECT id FROM accounts WHERE active = 1 ORDER BY id").all() as { id: number }[]).map((a) => a.id);
    for (const id of ids) {
      await withAccount(id, async () => {
        if (running.has(id) || !isWorkingTime(getLimits()) || isPaused().paused) return;
        const last = Math.max(Date.parse(stored().at) || 0, Date.parse(stored().tried ?? "") || 0);
        if (Date.now() - last < DAY) return;
        if ((await loggedIn()) !== true) return;
        running.add(id);
        try { await runSelfTest(withPages); }
        catch (e) { console.error(`[Wächter] Konto ${id}:`, (e as Error).message); }
        finally { running.delete(id); }
      });
    }
  };
  setTimeout(() => void tick(), 5 * 60_000).unref();
  setInterval(() => void tick().catch(() => {}), 30 * 60_000).unref();
}

export const watchdogRouter = express.Router();
const wrap = (fn: (req: express.Request) => unknown) => async (req: express.Request, res: express.Response) => {
  try { res.json((await fn(req)) ?? { ok: true }); } catch (e) { res.status(400).json({ error: klartext(e) }); }
};
const view = () => {
  const s = stored();
  return { at: s.at || null, note: s.note ?? "", checks: s.checks.map((c) => ({ ...c, ignored: s.ignore.includes(c.id), actions: PROBES.find((p) => p.id === c.id)?.actions.map((a) => ACTION_TEXT[a]) ?? [] })) };
};

let pages: Parameters<typeof startWatchdog>[0] | null = null;
export function mountWatchdog(app: express.Express, withPages: Parameters<typeof startWatchdog>[0]): void {
  pages = withPages;
  app.use(watchdogRouter);
}

watchdogRouter.get("/api/watchdog", wrap(() => view()));
watchdogRouter.post("/api/watchdog/run", wrap(async () => {
  const id = currentAccountId();
  if (!pages) throw new Error("Die Prüfung ist noch nicht bereit. Bitte warte einen Moment und versuche es noch einmal.");
  if (running.has(id)) throw new Error("Die Prüfung läuft schon. Bitte warte, bis sie fertig ist.");
  running.add(id);
  try { await runSelfTest(pages); } finally { running.delete(id); }
  return view();
}));
// Für den Fall, dass der Wächter irrt: eine Stelle bewusst weiter benutzen
watchdogRouter.post("/api/watchdog/ignore", wrap((req) => {
  const id = String(req.body?.id ?? "");
  if (!PROBES.some((p) => p.id === id)) throw new Error("Diese Prüfstelle gibt es nicht. Bitte lade die Seite neu.");
  const s = stored();
  const ignore = req.body?.on === false ? s.ignore.filter((x) => x !== id) : [...new Set([...s.ignore, id])];
  setAccountSetting("watchdog", { ...s, ignore });
  return view();
}));
