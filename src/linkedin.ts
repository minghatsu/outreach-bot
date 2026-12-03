/**
 * LinkedIn-Steuerung über einen sichtbaren Browser mit dauerhaftem Profil.
 *
 * Wichtig: Das Tool nutzt deine normale Anmeldung im Browserfenster und speichert kein Passwort.
 * Es klickt die Oberfläche wie ein Mensch, mit Tipp-Verzögerungen und kleinen Pausen.
 * LinkedIn ändert seine Oberfläche regelmäßig; die Selektoren unten sind daher bewusst
 * über sichtbare Beschriftungen (Deutsch und Englisch) statt über CSS-Klassen gebaut.
 */
import { chromium, type BrowserContext, type Page, type Locator } from "playwright";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync, writeFileSync, renameSync, rmSync, mkdirSync } from "node:fs";
import { DATA_DIR } from "./db.ts";
import { MAIN_ACCOUNT, currentAccountId, withAccount } from "./scope.ts";
import type { StepResult } from "./types.ts";
import { sleep } from "./util.ts";

/**
 * Jedes LinkedIn-Konto hat sein eigenes Browser-Profil und seine eigene gesicherte Anmeldung.
 * Das Hauptkonto (Nr. 1) nutzt weiter data/browser-profile, weitere Konten data/accounts/<Nr>/.
 * Welches Konto gemeint ist, steht in scope.ts (currentAccountId).
 */
interface AccountState {
  context: BrowserContext | null;
  contextPromise: Promise<BrowserContext> | null;
  headedUntil: number;
  contextHeadless: boolean;
  lastSave: number;
}
const states = new Map<number, AccountState>();
function st(): AccountState {
  const id = currentAccountId();
  let s = states.get(id);
  if (!s) states.set(id, (s = { context: null, contextPromise: null, headedUntil: 0, contextHeadless: true, lastSave: 0 }));
  return s;
}
const accountDir = (id = currentAccountId()) => (id === MAIN_ACCOUNT ? DATA_DIR : path.join(DATA_DIR, "accounts", String(id)));

/** Alle Browser-Aktionen laufen nacheinander, nie gleichzeitig auf derselben Seite. */
// Direkte Antworten (urgent) überholen wartende Aktionen, damit sie nicht hinter Abrufen oder Kampagnen hängen.
const waiting: { fn: () => Promise<unknown>; urgent: boolean; go: () => void }[] = [];
let busy = false;
function pump(): void {
  if (busy) return;
  const next = waiting.shift();
  if (!next) return;
  busy = true;
  next.go();
}
/** Läuft oder wartet gerade eine Browser-Aktion? */
export const browserBusy = (): boolean => busy || waiting.length > 0;
/**
 * Der Planer gibt jedem Schritt einen Rahmen mit. Läuft die Zeit ab, bevor der Schritt den Browser bekam,
 * wird er nicht mehr gestartet (sonst ginge er später noch raus, obwohl der Planer ihn schon abgehakt hat).
 */
export interface StepScope { aborted: boolean; started: boolean }
const scopeStore = new AsyncLocalStorage<StepScope>();
export const runInScope = <T>(scope: StepScope, fn: () => Promise<T>): Promise<T> => scopeStore.run(scope, fn);

export function exclusive<T>(fn: () => Promise<T>, urgent = false): Promise<T> {
  const scope = scopeStore.getStore();
  if (scope) scope.started = false; // bis der Browser frei ist
  const run = new Promise<T>((resolve, reject) => {
    const go = () => {
      if (scope?.aborted) { busy = false; reject(new Error("Der Schritt wurde nicht gestartet, weil der Browser lange belegt war. Der Bot versucht es später noch einmal.")); pump(); return; }
      if (scope) scope.started = true;
      fn().then(resolve, reject).finally(() => { busy = false; pump(); });
    };
    const at = urgent ? waiting.findIndex((w) => !w.urgent) : -1;
    if (at < 0) waiting.push({ fn, urgent, go }); else waiting.splice(at, 0, { fn, urgent, go });
    pump();
  });
  // nach jeder Aktion die Anmeldung sichern (höchstens einmal pro Minute)
  void run.then(() => saveSession(), () => saveSession()).catch(() => {});
  return run;
}

// ---- Anmeldung sichern ----
// Chrome schreibt Cookies nur verzögert auf die Platte. Wird das Programm hart beendet (Windows fährt
// herunter, Absturz, Update), fehlt die frische Anmeldung beim nächsten Start. Darum sichern wir die
// LinkedIn-Cookies zusätzlich selbst im Datenordner und setzen sie beim Start wieder ein, falls Chrome
// sie verloren hat. Die Datei bleibt bei Updates erhalten und liegt nur im Benutzerprofil.
export const SESSION_FILE = () => path.join(accountDir(), "linkedin-session.json");
const SAVE_EVERY_MS = 60_000;

type Cookie = Awaited<ReturnType<BrowserContext["cookies"]>>[number];
const isLinkedInCookie = (c: Cookie) => /(^|\.)linkedin\.com$/.test(c.domain.replace(/^\./, ""));
const hasAuth = (cs: Cookie[], now = Date.now() / 1000) =>
  cs.some((c) => c.name === "li_at" && c.value && (c.expires === -1 || c.expires > now));

/** Sichert die LinkedIn-Cookies, wenn eine Anmeldung da ist. */
async function saveSession(force = false): Promise<boolean> {
  const state = st();
  const ctx = state.context;
  if (!ctx || (!force && Date.now() - state.lastSave < SAVE_EVERY_MS)) return false;
  state.lastSave = Date.now();
  const cookies = (await ctx.cookies()).filter(isLinkedInCookie);
  if (!hasAuth(cookies)) return false;
  const tmp = SESSION_FILE() + ".tmp";
  mkdirSync(path.dirname(tmp), { recursive: true });
  writeFileSync(tmp, JSON.stringify({ savedAt: new Date().toISOString(), cookies }), { mode: 0o600 });
  renameSync(tmp, SESSION_FILE());
  return true;
}

/** Setzt gesicherte Cookies wieder ein, wenn Chrome beim Start keine gültige Anmeldung hat. */
export async function restoreSession(ctx: BrowserContext): Promise<boolean> {
  if (hasAuth((await ctx.cookies()).filter(isLinkedInCookie))) return false;
  let saved: Cookie[];
  try {
    saved = (JSON.parse(readFileSync(SESSION_FILE(), "utf8")) as { cookies: Cookie[] }).cookies ?? [];
  } catch {
    return false;
  }
  const now = Date.now() / 1000;
  const valid = saved.filter((c) => isLinkedInCookie(c) && (c.expires === -1 || c.expires > now));
  if (!hasAuth(valid, now)) return false;
  await ctx.addCookies(valid);
  return true;
}

const human = (min = 800, max = 2500) => sleep(min + Math.random() * (max - min));

/**
 * Normalerweise läuft der Browser unsichtbar (headless: kein Fenster, kein Taskleisten-Eintrag).
 * Nur für die Anmeldung per Hand (openLogin) wird er sichtbar neu gestartet, danach wieder unsichtbar.
 */
const HEADED_MS = 30 * 60_000;

export async function getContext(opts: { visible?: boolean } = {}): Promise<BrowserContext> {
  const state = st();
  const accountId = currentAccountId();
  const wantHeadless = !opts.visible && Date.now() >= state.headedUntil;
  if ((state.context || state.contextPromise) && state.contextHeadless !== wantHeadless) {
    // Anmeldung ist beendet (oder startet): Browser im anderen Modus neu starten
    await closeBrowser().catch(() => {});
  }
  if (state.context) return state.context;
  if (!state.contextPromise) {
    // Alle Browser-Aktionen laufen nacheinander: Browser anderer Konten, die gerade nichts tun, werden geschlossen (spart Arbeitsspeicher).
    // Ein Fenster, in dem du dich gerade anmeldest, bleibt offen.
    for (const [id, other] of states) {
      if (id !== accountId && (other.context || other.contextPromise) && Date.now() >= other.headedUntil) {
        await withAccount(id, () => closeBrowser()).catch(() => {});
      }
    }
    const channel = process.env.BROWSER_CHANNEL === "chromium" ? undefined : "chrome";
    state.contextHeadless = wantHeadless;
    state.contextPromise = chromium
      .launchPersistentContext(path.join(accountDir(), "browser-profile"), {
        headless: wantHeadless,
        channel,
        viewport: wantHeadless ? { width: 1366, height: 860 } : null,
        locale: "de-DE",
        args: wantHeadless ? [] : ["--start-maximized"],
      })
      .then(async (ctx) => {
        if (await restoreSession(ctx).catch(() => false)) console.log("LinkedIn-Anmeldung aus der Sicherung wiederhergestellt");
        state.context = ctx;
        // auch ohne Aktionen regelmäßig sichern, z. B. direkt nach der Anmeldung von Hand
        const timer = setInterval(() => void withAccount(accountId, () => saveSession()).catch(() => {}), 2 * 60_000);
        timer.unref();
        ctx.on("close", () => {
          clearInterval(timer);
          state.context = null;
          state.contextPromise = null;
        });
        return ctx;
      })
      .catch((err) => {
        state.contextPromise = null;
        throw err;
      });
  }
  return state.contextPromise;
}

async function getPage(opts: { visible?: boolean } = {}): Promise<Page> {
  const ctx = await getContext(opts);
  return ctx.pages().find((p) => !p.isClosed()) ?? (await ctx.newPage());
}

/** Schließt den Browser des aktuellen Kontos. */
async function closeBrowser(): Promise<void> {
  const state = st();
  // Auch einen Browser schließen, der gerade erst startet, sonst bleibt das Profil gesperrt
  const ctx = state.context ?? (state.contextPromise ? await state.contextPromise.catch(() => null) : null);
  if (ctx) await saveSession(true).catch(() => {});
  await ctx?.close();
  state.context = null;
  state.contextPromise = null;
}

/** Schließt die Browser aller Konten (Beenden des Programms). */
export async function closeAllBrowsers(): Promise<void> {
  await Promise.all([...states.keys()].map((id) => withAccount(id, () => closeBrowser()).catch(() => {})));
}

/** Öffnet LinkedIn, damit du dich einmal selbst anmelden kannst. */
/**
 * Öffnet LinkedIn im Bot-Browser. Bist du schon angemeldet, landest du direkt im Feed,
 * sonst leitet LinkedIn selbst zur Anmeldung weiter. Sobald der Feed erscheint, wird die Anmeldung gesichert.
 */
export function openLogin(): Promise<void> {
  return exclusive(async () => {
    st().headedUntil = Date.now() + HEADED_MS;
    const state = st();
    const accountId = currentAccountId();
    const page = await getPage({ visible: true });
    if (!watched.has(page)) {
      watched.add(page);
      page.on("framenavigated", (f) => {
        if (f === page.mainFrame() && /linkedin\.com\/feed/.test(f.url())) {
          // angemeldet: Anmeldung sichern, ab dem nächsten Abruf läuft der Browser wieder unsichtbar
          state.headedUntil = 0;
          void withAccount(accountId, () => saveSession(true)).catch(() => {});
        }
      });
    }
    await page.goto("https://www.linkedin.com/feed/");
  });
}
const watched = new WeakSet<Page>();

/**
 * Anmeldestatus, ohne den Browser zu öffnen oder eine Seite zu laden.
 * true/false aus dem offenen Browser oder der Sicherung, null = unbekannt (noch keine Sicherung).
 */
export async function sessionStatus(): Promise<{ loggedIn: boolean | null; browserOpen: boolean }> {
  const context = st().context;
  if (context) return { loggedIn: hasAuth((await context.cookies()).filter(isLinkedInCookie)), browserOpen: true };
  try {
    const saved = (JSON.parse(readFileSync(SESSION_FILE(), "utf8")) as { cookies: Cookie[] }).cookies ?? [];
    return { loggedIn: hasAuth(saved.filter(isLinkedInCookie)), browserOpen: false };
  } catch {
    return { loggedIn: null, browserOpen: false };
  }
}

export function isLoggedIn(): Promise<boolean> {
  return exclusive(() => isLoggedInInner());
}

async function isLoggedInInner(): Promise<boolean> {
  const page = await getPage();
  await page.goto("https://www.linkedin.com/feed/", { waitUntil: "domcontentloaded" });
  await human();
  const ok = !/\/login|\/authwall|\/checkpoint/.test(page.url());
  if (ok) await saveSession(true).catch(() => {});
  // abgemeldet (nicht nur eine Sicherheitsprüfung): alte Sicherung löschen, damit sie nicht wieder auflebt
  else if (/\/login|\/authwall/.test(page.url())) rmSync(SESSION_FILE(), { force: true });
  return ok;
}

/**
 * Für den Selektoren-Wächter (watchdog.ts): öffnet eigene LinkedIn-Seiten nur zum Lesen.
 * Bei Anmeldung, Prüfung oder Warnung von LinkedIn bricht es ab und meldet den Grund.
 */
export function withSelfTestPages<T>(fn: (go: (url: string) => Promise<Page>) => Promise<T>): Promise<T | { danger: string }> {
  if (driver) return Promise.resolve({ danger: "Testmodus" });
  return exclusive(async () => {
    const page = await getPage();
    const go = async (url: string) => {
      // Direkte Antworten gehen vor: der Test macht Platz und läuft später neu
      if (waiting.some((w) => w.urgent)) throw new SelfTestStop(SELF_TEST_YIELD);
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await human(2500, 5000);
      const danger = await detectDanger(page);
      if (danger) throw new SelfTestStop(danger);
      return page;
    };
    try { return await fn(go); }
    catch (e) { if (e instanceof SelfTestStop) return { danger: e.message }; throw e; }
  });
}
class SelfTestStop extends Error {}
const SELF_TEST_YIELD = "__platz-machen"; // gleich wie YIELD in watchdog.ts

/** Erkennt Warnzeichen von LinkedIn. Dann soll der ganze Planer pausieren. */
async function detectDanger(page: Page): Promise<string | null> {
  const url = page.url();
  if (/\/checkpoint|\/challenge|\/authwall|\/login/.test(url)) {
    return "LinkedIn verlangt eine Prüfung oder Anmeldung. Bitte erledige sie im LinkedIn-Fenster, danach geht es weiter.";
  }
  // Nur Dialoge, Warnhinweise und Banner prüfen, nicht den Profiltext selbst.
  const alerts = page.locator("[role=dialog], [role=alertdialog], [role=alert], .artdeco-toast-item, .artdeco-inline-feedback");
  const texts = await alerts.allInnerTexts().catch(() => [] as string[]);
  const text = texts.join("\n").toLowerCase();
  const warnings = [
    "weekly invitation limit",
    "wöchentliche einladungslimit",
    "wöchentliches limit für einladungen",
    "you've reached the weekly",
    "sie haben das wöchentliche",
    "unusual activity",
    "ungewöhnliche aktivität",
    "your account has been restricted",
    "ihr konto wurde eingeschränkt",
    "ihr konto ist vorübergehend eingeschränkt",
    "temporarily restricted",
  ];
  const hit = warnings.find((w) => text.includes(w));
  return hit ? `LinkedIn-Warnung erkannt („${hit}“). Planer pausiert.` : null;
}

/** Profil-Adresse prüfen und vereinheitlichen. Erlaubt Umlaute, Unicode und prozentkodierte Kennungen; ohne Abfrage, mit Schrägstrich am Ende. */
export function normalizeProfileUrl(url: string): string | null {
  const m = url.trim().match(/^https:\/\/(?:www\.)?linkedin\.com\/in\/([^/?#\s]+)\/?(?:[?#].*)?$/iu);
  return m ? `https://www.linkedin.com/in/${m[1]}/` : null;
}

/** Kennung so, wie LinkedIn sie im Link schreiben kann: roh und prozentkodiert. */
export function slugForms(slug: string): string[] {
  let dec = slug;
  try { dec = decodeURIComponent(slug); } catch { /* ungültig kodiert: roh lassen */ }
  return [...new Set([slug, dec, encodeURIComponent(dec)])].filter((x) => x && !/["\\\]\s]/.test(x));
}

async function openProfile(page: Page, rawUrl: string): Promise<StepResult | null> {
  const url = normalizeProfileUrl(rawUrl);
  if (!url) {
    return { kind: "skip", detail: "Beim Kontakt fehlt ein gültiger LinkedIn-Profil-Link. Bitte ergänze ihn unter Kontakte." };
  }
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await human(2000, 5000);
  const danger = await detectDanger(page);
  if (danger) return { kind: "pause", detail: danger };
  if (/\/404|unavailable/.test(page.url())) return { kind: "skip", detail: "Profil nicht gefunden" };
  // ein bisschen scrollen wie ein Mensch
  await page.mouse.wheel(0, 300 + Math.random() * 500);
  await human();
  return null;
}

/** Bereich mit den Hauptknöpfen oben im Profil. */
function topCard(page: Page): Locator {
  return page.locator("main section").first();
}

async function firstVisible(...locators: Locator[]): Promise<Locator | null> {
  for (const l of locators) {
    const first = l.first();
    if (await first.isVisible().catch(() => false)) return first;
  }
  return null;
}

async function typeHuman(target: Locator, text: string): Promise<void> {
  await target.click();
  const kb = target.page().keyboard;
  for (const ch of text) {
    // Zeilenumbruch nur mit Umschalttaste, sonst sendet LinkedIn (Eingabetaste = Senden) die Nachricht zu früh
    if (ch === "\n") await kb.press("Shift+Enter");
    else if (ch !== "\r") await kb.type(ch, { delay: 30 + Math.random() * 90 });
  }
}

/** Text auf einmal einfügen (Zeilenumbruch mit Umschalttaste), für direkte Antworten ohne Tipp-Verzögerung. */
async function typeFast(target: Locator, text: string): Promise<void> {
  await target.click();
  const kb = target.page().keyboard;
  const lines = text.replace(/\r/g, "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) await kb.press("Shift+Enter");
    if (lines[i]) await kb.insertText(lines[i]!);
  }
}

/**
 * Schickt den getippten Text ab: erst über den Senden-Knopf, falls LinkedIn einen zeigt.
 * Bei der Einstellung „Mit Eingabetaste senden“ gibt es keinen solchen Knopf, dann wird Enter gedrückt.
 * Danach muss das Textfeld leer sein, sonst gilt die Nachricht als nicht gesendet.
 */
export async function submitTypedMessage(scope: Locator, box: Locator, fast = false, onDispatched?: () => void): Promise<StepResult | null> {
  const wait = (a: number, b: number) => (fast ? sleep(100 + Math.random() * 60) : human(a, b));
  const send = await firstVisible(
    scope.getByRole("button", { name: /^(senden|send)$/i }),
    scope.locator("button.msg-form__send-button"),
  );
  if (send) {
    // Knopf ist da, aber evtl. noch ausgegraut: kurz warten statt Enter zu drücken
    for (let i = 0; i < (fast ? 20 : 6) && !(await send.isEnabled().catch(() => false)); i++) await wait(400, 600);
    if (!(await send.isEnabled().catch(() => false))) return { kind: "fail", detail: "Die Nachricht konnte nicht gesendet werden, nichts ist weg. Bitte schau im LinkedIn-Verlauf nach und versuche es später noch einmal." };
    onDispatched?.(); // ab hier kann die Nachricht raus sein (auch wenn der Klick selbst danach noch einen Fehler meldet)
    await send.click();
  } else {
    onDispatched?.();
    await box.press("Enter");
  }
  for (let i = 0; i < (fast ? 60 : 16); i++) {
    await wait(400, 600);
    // Lesefehler (Feld neu aufgebaut o. Ä.) zählt nicht als „gesendet“, es wird weiter geprüft
    const left = await box.innerText({ timeout: 1000 }).then((t) => t.trim(), () => null);
    if (left === "") return null;
  }
  return { kind: "fail", unsure: true, detail: "Es ist unklar, ob die Nachricht angekommen ist. Bitte schau im LinkedIn-Verlauf nach, bevor du sie noch einmal sendest." };
}

export type ConnectionState = "connected" | "pending" | "not_connected" | "unknown";

async function connectionState(page: Page): Promise<ConnectionState> {
  const card = topCard(page);
  if (await firstVisible(card.getByRole("button", { name: /ausstehend|pending/i }))) return "pending";
  const degree = (await card.innerText().catch(() => "")).match(/·\s*(1\.|1st)/i);
  if (degree) return "connected";
  if (await firstVisible(card.getByRole("button", { name: /vernetzen|connect/i }))) return "not_connected";
  return "unknown";
}

/**
 * Testmodus ("Trockenlauf"): ersetzt die echten LinkedIn-Aktionen durch eine Attrappe.
 * Wird nur von Tests gesetzt; echte Aktionen laufen sonst nie über diesen Weg.
 */
export interface LinkedInDriver {
  visitProfile(url: string): Promise<StepResult>;
  sendInvite(url: string, note?: string): Promise<StepResult>;
  withdrawInvite?(url: string, fullName: string): Promise<StepResult>;
  isConnected(url: string): Promise<StepResult & { connected?: boolean }>;
  sendMessage(url: string, text: string, fullName: string): Promise<StepResult>;
  followProfile?(url: string): Promise<StepResult>;
  likeLatestPost?(url: string): Promise<StepResult>;
  endorseSkill?(url: string): Promise<StepResult>;
  hasReplied(fullName: string, myName: string): Promise<boolean>;
  reactToMessage?(url: string, target: ReactTarget, emoji: string, on: boolean): Promise<StepResult>;
}
let driver: LinkedInDriver | null = null;
export function __setLinkedInDriver(d: LinkedInDriver | null): void {
  driver = d;
}

export const hasDriver = (): boolean => driver !== null;

export function visitProfile(url: string): Promise<StepResult> {
  if (driver) return driver.visitProfile(url);
  return exclusive(async () => {
    const page = await getPage();
    const r = await openProfile(page, url);
    return r ?? { kind: "done" };
  });
}

/** Rohdaten einer Profilseite (Text der Hauptspalte); die Auswertung steht in inbox/profile.ts. */
export interface LiProfileRaw {
  name: string;
  text: string;
  avatarUrl?: string;
}

/** Liest ein Profil wie ein Mensch (sichtbarer Browser, kleine Pausen). Nur zum Anreichern von Kontakten. */
export function readProfile(url: string): Promise<LiProfileRaw | { skip: string } | { danger: string }> {
  return exclusive(async () => {
    const page = await getPage();
    const r = await openProfile(page, url);
    if (r) return r.kind === "pause" ? { danger: r.detail ?? "LinkedIn-Warnung" } : { skip: r.detail ?? "Profil nicht lesbar" };
    // Berufserfahrung lädt erst beim Scrollen nach (und LinkedIn entlädt Abschnitte wieder): nach jedem Schritt Text sammeln
    const grab = () => page.evaluate(() => {
      const main = (document.querySelector("main") as HTMLElement | null) ?? document.body;
      const h1 = main.querySelector("h1")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
      const pic = [...main.querySelectorAll<HTMLImageElement>("img")]
        .filter((i) => /^https:\/\//.test(i.currentSrc || i.src) && !/ghost|static\.licdn/.test(i.currentSrc || i.src) && (i.naturalWidth || 0) >= 80)
        .map((i) => i.currentSrc || i.src)[0];
      return { name: h1, text: (main.innerText ?? "").slice(0, 20000), avatarUrl: pic };
    });
    const first = await grab();
    const parts = [first.text];
    try {
      for (let i = 0; i < 12; i++) {
        await page.mouse.wheel(0, 900); await human(600, 1200);
        const ls = (await grab()).text.split("\n");
        const hi = ls.findIndex((l) => /^(berufserfahrung|erfahrung|experience)$/i.test(l.trim()));
        if (hi >= 0) { parts.push(ls.slice(hi, hi + 16).join("\n")); break; }
      }
      await page.evaluate(() => window.scrollTo(0, 0));
    } catch { /* gesammelten Text trotzdem verwenden */ }
    return { name: first.name, text: parts.join("\n").slice(0, 60000), avatarUrl: first.avatarUrl };
  });
}

export function sendInvite(url: string, note?: string): Promise<StepResult> {
  if (driver) return driver.sendInvite(url, note);
  return exclusive(() => sendInviteInner(url, note));
}

async function sendInviteInner(url: string, note?: string): Promise<StepResult> {
  const page = await getPage();
  const r = await openProfile(page, url);
  if (r) return r;

  const state = await connectionState(page);
  // Keine echte Einladung gesendet: zählt nicht gegen das Einladungslimit
  if (state === "connected") return { kind: "done", detail: "bereits vernetzt", counts: false };
  if (state === "pending") return { kind: "done", detail: "Einladung bereits ausstehend", counts: false };

  const card = topCard(page);
  let connect = await firstVisible(card.getByRole("button", { name: /^(vernetzen|connect)$/i }),
    card.getByRole("button", { name: /einladen.*vernetzen|invite.*connect/i }));
  if (!connect) {
    // "Vernetzen" steckt manchmal im Menü "Mehr"
    const more = await firstVisible(card.getByRole("button", { name: /^(mehr|more)/i }));
    if (more) {
      await more.click();
      await human();
      connect = await firstVisible(page.getByRole("menuitem", { name: /vernetzen|connect/i }),
        page.locator("[role=menu] [aria-label*='vernetzen' i], [role=menu] [aria-label*='connect' i]"));
    }
  }
  if (!connect) return { kind: "skip", detail: "Bei dieser Person ist Vernetzen nicht möglich, vielleicht nur Folgen. Der Kontakt wird übersprungen." };
  await connect.click();
  await human();

  const dialog = page.getByRole("dialog");
  let noteUsed = false;
  if (note) {
    const addNote = await firstVisible(dialog.getByRole("button", { name: /notiz|add a note/i }));
    if (addNote) {
      await addNote.click();
      await human();
      const box = dialog.locator("textarea").first();
      // Gratis-Konten haben ein Notiz-Limit: dann fehlt das Textfeld, wir senden ohne Notiz weiter
      if (await box.isVisible().catch(() => false)) {
        await typeHuman(box, note.slice(0, 300)); // LinkedIn erlaubt max. 300 Zeichen
        await human();
        noteUsed = true;
      }
    }
  }
  const send = await firstVisible(
    dialog.getByRole("button", { name: /^(senden|send)$/i }),
    dialog.getByRole("button", { name: /ohne notiz senden|send without a note/i }),
  );
  if (!send) return { kind: "fail", detail: "Die Einladung konnte nicht abgeschickt werden. Bitte versuche es später noch einmal. Hilft das nicht, melde es unter Hilfe → Probleme." };
  await send.click();
  await human(2000, 4000);

  const danger = await detectDanger(page);
  if (danger) return { kind: "pause", detail: danger, delivered: true };
  if (!note) return { kind: "done" };
  return { kind: "done", detail: noteUsed ? "mit Notiz" : "ohne Notiz (LinkedIn erlaubt gerade keine Notiz)" };
}

// ---- Folgen, Beitrag liken, Fähigkeit bestätigen ----

/** Folgt dem Profil. Bei bereits vernetzten Kontakten steckt "Folgen" oft im Menü "Mehr". */
export function followProfile(url: string): Promise<StepResult> {
  if (driver) return driver.followProfile?.(url) ?? Promise.resolve({ kind: "done" });
  return exclusive(async () => {
    const page = await getPage();
    const r = await openProfile(page, url);
    if (r) return r;
    const card = topCard(page);
    if (await firstVisible(card.getByRole("button", { name: /^(folge ich|following)/i }))) {
      return { kind: "done", detail: "Folgt schon", counts: false };
    }
    let follow = await firstVisible(card.getByRole("button", { name: /^(folgen|follow)$/i }));
    if (!follow) {
      const more = await firstVisible(card.getByRole("button", { name: /^(mehr|more)/i }));
      if (more) {
        await more.click();
        await human();
        follow = await firstVisible(page.getByRole("menuitem", { name: /^(folgen|follow)\b/i }));
      }
    }
    if (!follow) return { kind: "done", detail: "Bei dieser Person ist Folgen nicht möglich. Der Schritt ist erledigt.", counts: false };
    await follow.click();
    await human(2000, 4000);
    const danger = await detectDanger(page);
    return danger ? { kind: "pause", detail: danger } : { kind: "done" };
  });
}

/** Liked den neuesten Beitrag aus der Aktivität der Person. */
export function likeLatestPost(url: string): Promise<StepResult> {
  if (driver) return driver.likeLatestPost?.(url) ?? Promise.resolve({ kind: "done" });
  return exclusive(async () => {
    const page = await getPage();
    const check = await openProfile(page, url);
    if (check) return check;
    // Nur der Pfad des Profils, ohne Abfrage oder Anker
    const base = new URL(url);
    await page.goto(`${base.origin}${base.pathname.replace(/\/?$/, "/")}recent-activity/shares/`, { waitUntil: "domcontentloaded" });
    await human(2500, 5000);
    const danger = await detectDanger(page);
    if (danger) return { kind: "pause", detail: danger };
    // Nur im ersten Beitrag suchen, nicht bei Kommentaren oder fremden Beiträgen weiter unten
    const post = page.locator(".feed-shared-update-v2, [data-urn*='activity'], main li").first();
    const like = await firstVisible(
      post.locator("button[aria-pressed=false][aria-label*='Gefällt mir' i], button[aria-pressed=false][aria-label^='Like' i], button[aria-pressed=false][aria-label*='React Like' i]"),
    );
    if (!like) return { kind: "done", detail: "Diese Person hat keinen Beitrag zum Liken. Der Schritt ist erledigt.", counts: false };
    await like.click();
    await human(1500, 3500);
    const d2 = await detectDanger(page);
    return d2 ? { kind: "pause", detail: d2 } : { kind: "done" };
  });
}

/** Bestätigt die erste Fähigkeit der Person, die noch nicht bestätigt wurde. */
export function endorseSkill(url: string): Promise<StepResult> {
  if (driver) return driver.endorseSkill?.(url) ?? Promise.resolve({ kind: "done" });
  return exclusive(async () => {
    const page = await getPage();
    const r = await openProfile(page, url);
    if (r) return r;
    const section = page.locator("section:has(#skills), section:has([id*=skills])").first();
    await section.scrollIntoViewIfNeeded().catch(() => {});
    await human();
    const btn = await firstVisible(section.getByRole("button", { name: /\b(bestätigen|endorse)\b/i }));
    if (!btn) return { kind: "done", detail: "Bei dieser Person gibt es keine Fähigkeit zum Bestätigen. Der Schritt ist erledigt.", counts: false };
    await btn.click();
    await human(1500, 3500);
    const danger = await detectDanger(page);
    return danger ? { kind: "pause", detail: danger } : { kind: "done" };
  });
}

/** Meldung, wenn die Einladung am Ende der Liste „Gesendet“ nicht mehr auftaucht (angenommen oder schon zurückgezogen). */
export const WITHDRAW_GONE = "Einladung nicht mehr in der Liste";
const WITHDRAW_MAX_SCROLLS = 100;

/** Zieht eine offene Einladung über die Liste „Gesendet“ zurück. */
export function withdrawInvite(url: string, fullName: string): Promise<StepResult> {
  if (driver?.withdrawInvite) return driver.withdrawInvite(url, fullName);
  if (driver) return Promise.resolve({ kind: "skip", detail: "Zurückziehen im Testmodus nicht verfügbar" });
  return exclusive(async () => {
    const page = await getPage();
    await page.goto("https://www.linkedin.com/mynetwork/invitation-manager/sent/", { waitUntil: "domcontentloaded" });
    await human(2000, 4000);
    const danger = await detectDanger(page);
    if (danger) return { kind: "pause" as const, detail: danger };
    const norm = normalizeProfileUrl(url);
    const forms = norm ? slugForms(norm.match(/\/in\/([^/]+)\//)![1]) : [];
    if (!forms.length) return { kind: "skip" as const, detail: "Beim Kontakt fehlt ein gültiger LinkedIn-Profil-Link. Bitte ergänze ihn unter Kontakte." };
    const hrefs = forms.map((f) => `a[href*="/in/${f}"]`).join(", ");
    // Liste nachladen (LinkedIn lädt nur ~10 pro Schub): bis zum Treffer oder Listenende scrollen
    const rows = () => page.locator("div[role=listitem], li").filter({ has: page.locator(hrefs) }).first();
    const items = page.locator("div[role=listitem], li");
    let row = rows();
    let stale = 0;
    let last = await items.count().catch(() => 0);
    for (let i = 0; i < WITHDRAW_MAX_SCROLLS && stale < 3 && !(await row.isVisible().catch(() => false)); i++) {
      await page.mouse.wheel(0, 1600);
      await human(1200, 2600);
      const danger2 = await detectDanger(page);
      if (danger2) return { kind: "pause" as const, detail: danger2 };
      const n = await items.count().catch(() => 0);
      stale = n > last ? 0 : stale + 1;
      last = n;
      row = rows();
    }
    if (!(await row.isVisible().catch(() => false))) {
      // Nur am echten Listenende gilt die Einladung als „nicht mehr offen“. Sonst später nochmal versuchen.
      if (stale >= 3) return { kind: "done" as const, detail: WITHDRAW_GONE };
      return { kind: "skip" as const, detail: "Die Einladung wurde noch nicht gefunden. Der Planer versucht es später noch einmal." };
    }
    const sel = /zurückziehen|withdraw/i;
    const btn = await firstVisible(
      row.getByRole("link", { name: sel }),
      row.getByRole("button", { name: sel }),
      row.locator('[aria-label*="zurückziehen" i], [aria-label*="withdraw" i]'),
    );
    if (!btn) return { kind: "fail" as const, detail: "Die Einladung ließ sich nicht zurückziehen. Bitte versuche es später noch einmal." };
    await btn.click();
    await human();
    const confirm = await firstVisible(
      page.getByRole("dialog").getByRole("button", { name: /^(zurückziehen|withdraw)$/i }),
      page.getByRole("alertdialog").getByRole("button", { name: /^(zurückziehen|withdraw)$/i }),
      page.getByRole("dialog").getByRole("button", { name: /zurückziehen|withdraw/i }),
    );
    if (confirm) { await confirm.click(); await human(1500, 3000); }
    const d2 = await detectDanger(page);
    if (d2) return { kind: "pause" as const, detail: d2 };
    return { kind: "done" as const, detail: `Einladung an ${fullName} zurückgezogen` };
  });
}

export function isConnected(url: string): Promise<StepResult & { connected?: boolean }> {
  if (driver) return driver.isConnected(url);
  return exclusive(async () => {
    const page = await getPage();
    const r = await openProfile(page, url);
    if (r) return r;
    const state = await connectionState(page);
    return { kind: "done" as const, connected: state === "connected" };
  });
}

/** Alle offenen Chatfenster unten rechts schließen, damit nichts im falschen Chat landet. */
async function closeAllChats(page: Page): Promise<void> {
  const buttons = page.getByRole("button", { name: /unterhaltung schließen|close your conversation|close your draft/i });
  for (let i = 0; i < 10; i++) {
    const b = buttons.first();
    if (!(await b.isVisible().catch(() => false))) break;
    await b.click().catch(() => {});
    await human(300, 800);
    // ggf. Entwurf verwerfen
    const discard = await firstVisible(page.getByRole("button", { name: /verwerfen|discard/i }));
    await discard?.click().catch(() => {});
  }
}

export function sendMessage(url: string, text: string, fullName: string): Promise<StepResult> {
  if (driver) return driver.sendMessage(url, text, fullName);
  return exclusive(() => sendMessageInner(url, text, fullName));
}

async function sendMessageInner(url: string, text: string, fullName: string): Promise<StepResult> {
  const page = await getPage();
  const r = await openProfile(page, url);
  if (r) return r;
  await closeAllChats(page);

  const msgBtn = await firstVisible(topCard(page).getByRole("button", { name: /nachricht|message/i }),
    topCard(page).getByRole("link", { name: /nachricht|message/i }));
  if (!msgBtn) return { kind: "skip", detail: "Eine Nachricht ist nicht möglich, vermutlich seid ihr noch nicht vernetzt. Der Kontakt wird übersprungen." };
  await msgBtn.click();
  await human(1500, 3000);

  // Nur im Chatfenster dieser Person arbeiten (Kopfzeile enthält ihren Namen).
  const firstName = fullName.split(" ")[0] ?? "";
  const windows = page.locator(".msg-overlay-conversation-bubble, .msg-convo-wrapper, [class*=conversation-bubble]");
  const chat = windows.filter({ hasText: firstName }).last();
  if (!firstName || !(await chat.isVisible().catch(() => false))) {
    return { kind: "fail", detail: "Das Chatfenster dieser Person war nicht eindeutig, deshalb wurde nichts gesendet. Bitte schreibe ihr direkt in LinkedIn." };
  }
  const box = chat.locator("div[role=textbox][contenteditable=true]").first();
  if (!(await box.isVisible().catch(() => false))) {
    return { kind: "fail", detail: "Die Nachricht konnte nicht geschrieben werden. Bitte versuche es später noch einmal." };
  }
  await typeHuman(box, text);
  await human();
  // Erst nach dem Klick auf „Senden“ kann die Nachricht raus sein: ein Fehler danach darf nie zu einem zweiten Versuch führen
  let stage: "vor" | "abgeschickt" | "bestaetigt" = "vor";
  try {
    const failed = await submitTypedMessage(chat, box, false, () => { stage = "abgeschickt"; });
    if (failed) return failed;
    stage = "bestaetigt";
    await human(1500, 3000);
    await closeAllChats(page);
    const danger = await detectDanger(page);
    if (danger) return { kind: "pause", detail: danger, delivered: true };
    return { kind: "done" };
  } catch (err) {
    if (stage === "bestaetigt") return { kind: "done", detail: "Gesendet, danach gab es einen Fehler beim Aufräumen" };
    const msg = (err as Error).message.split("\n")[0].slice(0, 120);
    // Der Fehler kam, bevor „Senden“ gedrückt wurde: dann ist nichts gesendet und ein neuer Versuch ist sicher
    if (stage === "vor") {
      return { kind: "fail", detail: "Die Nachricht konnte nicht abgeschickt werden, es wurde nichts gesendet. Bitte versuche es später noch einmal." };
    }
    return { kind: "fail", unsure: true, detail: `Es ist unklar, ob die Nachricht angekommen ist (${msg}). Bitte schau im LinkedIn-Verlauf nach, bevor du sie noch einmal sendest.` };
  }
}

/**
 * Prüft, ob in der Unterhaltung mit dieser Person die letzte Nachricht von ihr stammt.
 * Einfache Variante über das Messaging-Postfach: sucht nach dem Namen und liest die Vorschau.
 */
export function hasReplied(fullName: string, myName: string): Promise<boolean> {
  if (driver) return driver.hasReplied(fullName, myName);
  return exclusive(() => hasRepliedInner(fullName, myName));
}

async function hasRepliedInner(fullName: string, myName: string): Promise<boolean> {
  const page = await getPage();
  await page.goto("https://www.linkedin.com/messaging/", { waitUntil: "domcontentloaded" });
  await human(2000, 4000);
  const search = await firstVisible(page.getByPlaceholder(/nachrichten durchsuchen|search messages/i));
  if (!search) return false;
  await search.fill("");
  await typeHuman(search, fullName);
  await page.keyboard.press("Enter");
  await human(2000, 4000);
  const firstThread = page.locator("li.msg-conversation-listitem, li[class*=conversation]").first();
  if (!(await firstThread.isVisible().catch(() => false))) return false;
  const preview = (await firstThread.innerText()).trim();
  // Vorschau beginnt bei eigenen Nachrichten mit "Sie:" / "You:" oder dem eigenen Namen
  const mine = /(^|\n)\s*(sie|you|ich)\s*:/i.test(preview) || (myName && preview.includes(`${myName}:`));
  return !mine;
}

// ---- Inbox: Unterhaltungen lesen und beantworten ----

export interface LiThreadSummary {
  threadId: string;
  url: string;
  name: string;
  preview: string;
  timeLabel: string;
  unread: boolean;
  avatarUrl?: string;
}

export interface LiMessage {
  sender: string;
  dayLabel: string;
  timeLabel: string;
  text: string;
  /** Emoji-Reaktionen unter der Nachricht (mine = von mir). Fehlt das Feld, wurde nichts gelesen. */
  reactions?: { emoji: string; mine: boolean }[];
}

export interface LiThread {
  name: string;
  profileUrl: string | null;
  messages: LiMessage[];
  /** Profilbild des Gegenübers (falls gefunden) */
  avatarUrl?: string;
  /** LinkedIn zeigt „Gesehen“ unter meiner letzten Nachricht */
  seen?: boolean;
}

const THREAD_URL = /^https:\/\/www\.linkedin\.com\/messaging\/thread\/([^/?#]+)\/?/;

/**
 * Scrollt die Unterhaltungsliste bis ganz nach unten, bis mehrere Runden lang nichts Neues nachgeladen wird.
 * Gezählt werden Links auf Unterhaltungen, ersatzweise die sichtbaren Zeilen (erkannt an ihrer Uhrzeit).
 * Gibt für die Fehlersuche zurück, wie viele Einträge es am Ende waren.
 */
async function scrollListToEnd(page: Page, max: number): Promise<{ rows: number; rounds: number; info: string }> {
  let last = -1, same = 0, i = 0, info = "";
  for (; i < 120 && same < 5; i++) {
    const n = await page
      .evaluate((timeSrc) => {
        const timeRe = new RegExp(timeSrc, "i");
        const vis = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 3 && r.height > 3 && r.left < window.innerWidth * 0.45; };
        const links = document.querySelectorAll('a[href*="/messaging/thread/"]').length;
        const leaves = [...document.querySelectorAll("main *")].filter((e) => e.children.length === 0 && timeRe.test((e.textContent ?? "").replace(/\s+/g, " ").trim()) && vis(e));
        const count = links || leaves.length;
        // Scroll-Container der Liste: das scrollbare Element, das die meisten Zeilen (Uhrzeiten) enthält
        let box: Element | null = null, best = 0;
        for (const c of document.querySelectorAll("main *, main")) {
          if (!(c.scrollHeight > c.clientHeight + 20) || !/(auto|scroll)/.test(getComputedStyle(c).overflowY)) continue;
          const n = leaves.filter((l) => c.contains(l)).length;
          if (n > best || (n === best && n > 0 && box && box.contains(c))) { best = n; box = c; }
        }
        if (box) box.scrollTop = box.scrollHeight;
        const r = (box ?? leaves[leaves.length - 1])?.getBoundingClientRect();
        return { count, info: box ? `Container ${box.tagName} h=${box.clientHeight} gesamt=${box.scrollHeight} oben=${Math.round(box.scrollTop)}` : "kein Scroll-Container gefunden", x: r ? Math.round(r.left + r.width / 2) : 0, y: r ? Math.round(Math.min(Math.max(r.top + r.height / 2, 50), window.innerHeight - 50)) : 0 };
      }, TIME_LIKE.source)
      .then(async (r) => {
        // echtes Mausrad über der Liste: so lädt LinkedIn zuverlässig nach (reines Setzen von scrollTop reicht oft nicht)
        if (r.x && r.y) {
          await page.mouse.move(r.x, r.y).catch(() => {});
          for (let k = 0; k < 3; k++) { await page.mouse.wheel(0, 1200).catch(() => {}); await human(250, 500); }
        }
        info = r.info;
        return r.count;
      })
      .catch(() => 0);
    if (n >= max) { last = n; break; }
    same = n === last ? same + 1 : 0;
    last = n;
    await human(1200, 2200);
  }
  return { rows: last, rounds: i, info };
}

const TIME_LIKE = /^(\d{1,2}:\d{2}(\s?[AP]M)?|heute|gestern|today|yesterday|mo|di|mi|do|fr|sa|so|mon|tue|wed|thu|fri|sat|sun|\d{1,2}\.\s?[a-zäöü]{3,}\.?|[a-z]{3,4}\.? \d{1,2})$/i;

/**
 * Ersatzweg: LinkedIn zeigt die Unterhaltungen als anklickbare Zeilen ohne Link. Die Zeilen werden an ihrer
 * Uhrzeit erkannt (linke Spalte), nacheinander angeklickt, und die Unterhaltungs-ID kommt aus der Adresse.
 */
/** Für die Diagnose: die zuletzt auf der Seite erkannten Zeilen (vor dem Übernehmen) */
let lastListRows: string[] = [];
/** Unbekannte Zeilen, die in diesem Durchgang wegen der Klick-Obergrenze noch nicht angeklickt wurden */
let listBacklog = 0;
export const listLeftover = () => listBacklog;
/** Pro Durchgang höchstens so viele Unterhaltungen anklicken, mit menschlichen Pausen dazwischen */
const MAX_CLICKS_PER_RUN = 100;

export async function readListByClicking(page: Page, max: number, known?: Map<string, string>): Promise<LiThreadSummary[]> {
  const rows = await page.evaluate((timeSrc) => {
    const timeRe = new RegExp(timeSrc, "i");
    const txt = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();
    const leaves = [...document.querySelectorAll("main *")].filter(
      (e) => e.children.length === 0 && timeRe.test(txt(e)) && e.getBoundingClientRect().left < window.innerWidth * 0.45 && e.getBoundingClientRect().width > 3 && e.getBoundingClientRect().height > 3, // unsichtbare Doppelgänger (für Screenreader) ignorieren
    );
    const rowsEls: Element[] = [];
    for (const t of leaves) {
      let el: Element = t;
      for (let i = 0; i < 12 && el.parentElement && el.parentElement.tagName !== "MAIN"; i++) {
        const par: Element = el.parentElement;
        if (leaves.some((o) => par.contains(o) && !el.contains(o))) break;
        el = par;
      }
      if (!rowsEls.includes(el)) rowsEls.push(el);
    }
    return rowsEls.map((el, i) => {
      el.setAttribute("data-ob-row", String(i));
      const lines: string[] = [];
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const t = (n.textContent ?? "").replace(/\s+/g, " ").trim();
        if (t && !/^(status|online|offline|erreichbar)/i.test(t) && !timeRe.test(t) && !lines.includes(t)) lines.push(t);
      }
      const time = [...el.querySelectorAll("*")].map(txt).find((t) => timeRe.test(t)) ?? "";
      const avatarUrl = [...el.querySelectorAll("img")].map((im) => im.currentSrc || im.src).find((u) => /^https:\/\//.test(u) && !/ghost|static\.licdn/.test(u)) ?? "";
      return { i, avatarUrl, name: lines[0] ?? "", preview: lines.slice(1).join(" ").slice(0, 300), timeLabel: time, unread: /ungelesen|unread/i.test(el.textContent ?? "") };
    });
  }, TIME_LIKE.source);
  const out: LiThreadSummary[] = [];
  let clicks = 0;
  listBacklog = 0;
  lastListRows = rows.map((r) => `${r.name || "(ohne Namen)"} | ${r.timeLabel}`);
  for (const r of rows.slice(0, max)) {
    if (!r.name) continue;
    const knownId = known?.get(r.name.replace(/\s*(Online-)?Status\s*:.*$/i, "").trim().toLowerCase());
    if (knownId && !out.some((o) => o.threadId === knownId)) {
      // schon bekannte Unterhaltung: ID aus der Datenbank, kein Klick nötig
      out.push({ threadId: knownId, url: `https://www.linkedin.com/messaging/thread/${knownId}/`, name: r.name, preview: r.preview, timeLabel: r.timeLabel, unread: r.unread, avatarUrl: r.avatarUrl || undefined });
      continue;
    }
    if (clicks >= MAX_CLICKS_PER_RUN) { listBacklog++; continue; }
    clicks++;
    const before = page.url();
    try {
      await page.locator(`[data-ob-row="${r.i}"]`).first().click({ timeout: 5000 });
      await page.waitForURL((u) => THREAD_URL.test(u.toString()) && (u.toString() !== before || out.length === 0), { timeout: 8000 }).catch(() => {});
    } catch {
      continue;
    }
    const m = page.url().match(THREAD_URL);
    if (!m || out.some((o) => o.threadId === m[1])) continue;
    out.push({ threadId: m[1], url: `https://www.linkedin.com/messaging/thread/${m[1]}/`, name: r.name.replace(/\s*(Online-)?Status\s*:.*$/i, "").trim(), preview: r.preview, timeLabel: r.timeLabel, unread: r.unread, avatarUrl: r.avatarUrl || undefined });
    await human(3000, 7000);
  }
  return out;
}

/** Liest die neuesten Unterhaltungen aus der Nachrichtenliste (öffnet keine einzelne Unterhaltung). */
export function readConversationList(max = 20, known?: Map<string, string>): Promise<LiThreadSummary[] | { danger: string }> {
  // Wurde das Browserfenster mittendrin geschlossen, einmal mit einem frischen Fenster wiederholen
  return exclusive(() => readConversationListInner(max, known).catch((e) => {
    if (!/has been closed/i.test((e as Error).message)) throw e;
    return readConversationListInner(max, known).catch((e2) => {
      if (/has been closed/i.test((e2 as Error).message)) throw new Error("Das LinkedIn-Fenster wurde während des Abrufs geschlossen. Bitte lass es offen und rufe die Nachrichten noch einmal ab.");
      throw e2;
    });
  }));
}

function readConversationListInner(max: number, known?: Map<string, string>): Promise<LiThreadSummary[] | { danger: string }> {
  return (async () => {
    const page = await getPage();
    await page.goto("https://www.linkedin.com/messaging/", { waitUntil: "domcontentloaded" });
    await human(2500, 5000);
    const danger = await detectDanger(page);
    if (danger) return { danger };
    // Warten, bis LinkedIn die Liste wirklich geladen hat (die Seite baut sich nach dem Laden erst auf)
    const threadLink = page.locator('a[href*="/messaging/thread/"]').first();
    await threadLink.waitFor({ state: "attached", timeout: 20_000 }).catch(() => {});
    const scrolled = await scrollListToEnd(page, max);
    // Unabhängig von LinkedIns CSS-Klassen: jeder Link auf eine Unterhaltung samt seinem Listeneintrag
    const rows = await page.evaluate(() => {
      const seen = new Set<string>();
      const res: { href: string; name: string; preview: string; timeLabel: string; unread: boolean; avatarUrl: string }[] = [];
      const pic = (el: Element) => [...el.querySelectorAll<HTMLImageElement>("img")].map((i) => i.currentSrc || i.src).find((u) => /^https:\/\//.test(u) && !/ghost|static\.licdn/.test(u)) ?? "";
      for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href*="/messaging/thread/"]')) {
        if (!a.href || seen.has(a.href)) continue;
        seen.add(a.href);
        const item = a.closest("li, [role=listitem], [role=option]") ?? a.parentElement ?? a;
        const lines: string[] = [];
        const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const t = (n.textContent ?? "").replace(/\s+/g, " ").trim();
          if (t && !/^(status|online|offline)\b/i.test(t)) lines.push(t);
        }
        const nameEl = item.querySelector("h3, h4, [class*=participant-names], [class*=name]");
        const name = (nameEl?.textContent ?? lines[0] ?? "").replace(/\s+/g, " ").trim();
        const rest = lines.filter((l) => l !== name);
        const timeLabel = rest.find((l) => /^(\d{1,2}:\d{2}|heute|gestern|today|yesterday|mo|di|mi|do|fr|sa|so|mon|tue|wed|thu|fri|sat|sun|\d{1,2}\.\s?\w+|\w{3,9}\.? \d{1,2})/i.test(l) && l.length <= 14) ?? "";
        const preview = rest.filter((l) => l !== timeLabel).join(" ").slice(0, 300);
        const unread = !!item.querySelector('[class*=unread], [class*=notification-badge--show]') || /unread|ungelesen/i.test((item as HTMLElement).innerText ?? "");
        res.push({ href: a.href, name, preview, timeLabel, unread, avatarUrl: pic(item) });
      }
      return res;
    });
    const out: LiThreadSummary[] = [];
    for (const r of rows) {
      const m = r.href.match(THREAD_URL);
      if (!m || !r.name) continue;
      out.push({ threadId: m[1], url: `https://www.linkedin.com/messaging/thread/${m[1]}/`, name: r.name.replace(/\s*(Online-)?Status\s*:.*$/i, "").trim(), preview: r.preview, timeLabel: r.timeLabel, unread: r.unread, avatarUrl: r.avatarUrl || undefined });
      if (out.length >= max) break;
    }
    if (!out.length) out.push(...(await readListByClicking(page, max, known)));
    // Fehlersuche: wie viele Einträge hat LinkedIn selbst gezeigt, wie viele wurden übernommen (immer ablegen, überschreibt)
    try {
      const dir = path.join(DATA_DIR, "diagnose");
      mkdirSync(dir, { recursive: true });
      await page.screenshot({ path: path.join(dir, "linkedin-liste.png") }).catch(() => {});
      writeFileSync(path.join(dir, "linkedin-liste.txt"), `${new Date().toISOString()}\nEinträge nach dem Scrollen: ${scrolled.rows} (Runden: ${scrolled.rounds}) ${scrolled.info}\nübernommen: ${out.length}\nerkannte Zeilen (${lastListRows.length}):\n${lastListRows.join("\n")}\nübernommen:\n${out.map((o) => `${o.name} | ${o.timeLabel}`).join("\n")}\n`);
    } catch { /* nur Diagnose */ }
    if (!out.length) {
      // Nichts gefunden: Bild und Seitenaufbau für die Fehlersuche sichern und laut scheitern
      const dir = path.join(DATA_DIR, "diagnose");
      mkdirSync(dir, { recursive: true });
      await page.screenshot({ path: path.join(dir, "linkedin-nachrichten.png") }).catch(() => {});
      const text = await page.evaluate(() => document.body.innerText.slice(0, 1500)).catch(() => "");
      writeFileSync(path.join(dir, "linkedin-nachrichten.txt"), `${page.url()}\n${await page.title().catch(() => "")}\n\n${text}`);
      const html = await page.evaluate(() => (document.querySelector("main") ?? document.body).outerHTML.replace(/<svg[\s\S]*?<\/svg>/g, "").slice(0, 60000)).catch(() => "");
      writeFileSync(path.join(dir, "linkedin-nachrichten.html"), html);
      throw new Error("Auf der LinkedIn-Nachrichtenseite wurden keine Unterhaltungen gefunden. Bitte öffne LinkedIn selbst und schau, ob die Nachrichten dort erscheinen. Bild und Text zur Fehlersuche liegen im Datenordner unter „diagnose“.");
    }
    return out;
  })();
}

/** Öffnet eine Unterhaltung und liest die sichtbaren Nachrichten. */
export function readThread(url: string): Promise<LiThread | { danger: string }> {
  return exclusive(async () => {
    if (!THREAD_URL.test(url)) throw new Error("Das ist keine LinkedIn-Unterhaltung. Bitte öffne die Unterhaltung in der Inbox noch einmal.");
    const page = await getPage();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await human(2500, 5000);
    const danger = await detectDanger(page);
    if (danger) return { danger };
    // einmal nach oben scrollen, um etwas mehr Verlauf zu laden
    const box = page.locator(".msg-s-message-list, .msg-s-message-list-container").first();
    await box.hover().catch(() => {});
    await page.mouse.wheel(0, -1500);
    await human(1500, 3000);
    return readThreadDom(page);
  });
}

/** Liest die geöffnete Unterhaltung aus der Seite (ohne Navigation, damit es sich mit einer Attrappe testen lässt). */
export function readThreadDom(page: Page): Promise<LiThread> {
  {
    return page.evaluate(() => {
      const txt = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
      const name = txt(document.querySelector(".msg-entity-lockup__entity-title, #thread-detail-jump-target, .msg-thread__link-to-profile"));
      const prof = document.querySelector<HTMLAnchorElement>('a.msg-thread__link-to-profile[href*="/in/"], .msg-entity-lockup a[href*="/in/"], .msg-s-message-list a[href*="/in/"]');
      const messages: { sender: string; dayLabel: string; timeLabel: string; text: string; reactions?: { emoji: string; mine: boolean }[] }[] = [];
      // Reaktionen unter einer Nachricht: Chips mit Emoji (und Zahl). „mine“ = ausgewählt bzw. mit Hinweis auf mich.
      const EMOJI = /\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}])*/gu;
      const readReactions = (li: Element) => {
        const out: { emoji: string; mine: boolean }[] = [];
        for (const el of li.querySelectorAll<HTMLElement>('[class*="reaction"]:not(button[class*="trigger"]):not([class*="trigger"]):not([class*="toolbar"]):not([class*="picker"])')) {
          if (el.querySelector('[class*="reaction"]')) continue; // nur die innersten Chips
          const label = `${el.getAttribute("aria-label") ?? ""} ${el.innerText ?? el.textContent ?? ""}`;
          const mine = el.getAttribute("aria-pressed") === "true" || /(^|[-_\s])(active|selected|self|mine)\b/i.test(el.className?.toString?.() ?? "") || /\b(du|you)\b/i.test(el.getAttribute("aria-label") ?? "");
          for (const e of label.match(EMOJI) ?? []) if (!out.some((o) => o.emoji === e && o.mine === mine)) out.push({ emoji: e, mine });
        }
        return out;
      };
      let day = "", sender = "", time = "";
      for (const li of document.querySelectorAll("li.msg-s-message-list__event")) {
        const h = li.querySelector("time.msg-s-message-list__time-heading");
        if (h) day = txt(h);
        const n = li.querySelector(".msg-s-message-group__name");
        if (n) sender = txt(n);
        const t = li.querySelector("time.msg-s-message-group__timestamp");
        if (t) time = txt(t);
        for (const b of li.querySelectorAll<HTMLElement>(".msg-s-event-listitem__body")) {
          const text = (b.innerText ?? b.textContent ?? "").trim();
          if (text) messages.push({ sender, dayLabel: day, timeLabel: time, text, reactions: readReactions(li) });
        }
      }
      if (!messages.length) {
        // Ersatz, falls LinkedIn die Zeilen anders aufbaut: alle Nachrichtentexte samt nächstem Absendernamen
        for (const b of document.querySelectorAll<HTMLElement>('[class*="event-listitem__body"], [class*="msg-s-event__content"] p')) {
          const text = (b.innerText ?? b.textContent ?? "").trim();
          const grp = b.closest('[class*="message-group"], li');
          const n = grp?.querySelector('[class*="message-group__name"]');
          const t = grp?.querySelector("time");
          if (text) messages.push({ sender: n ? txt(n) : sender, dayLabel: day, timeLabel: t ? txt(t) : time, text, reactions: grp ? readReactions(grp) : undefined });
        }
      }
      // nur Bilder aus dem Kopf der offenen Unterhaltung; ohne Treffer kein Bild (sonst käme das der ersten Listenzeile)
      const pics = [...document.querySelectorAll<HTMLImageElement>(".msg-entity-lockup img, .msg-thread__link-to-profile img")].filter((i) => /^https:\/\//.test(i.currentSrc || i.src) && !/ghost|static\.licdn/.test(i.currentSrc || i.src));
      const avatarUrl = pics[0]?.currentSrc || pics[0]?.src;
      // „Gesehen“ nur, wenn unter der allerletzten Nachricht ein echtes Profilbild bzw. der Text steht (leere Hüllen und ältere Nachrichten zählen nicht)
      const lastLi = [...document.querySelectorAll<HTMLElement>("li.msg-s-message-list__event")].pop();
      const seen = !!lastLi && (
        [...lastLi.querySelectorAll<HTMLImageElement>('[class*="seen-receipt"] img, [class*="read-receipt"] img')].some((i) => !!(i.currentSrc || i.src)) ||
        /(^|\n)\s*(Gesehen|Seen)(\s|$)/m.test(lastLi.innerText ?? ""));
      return { name, profileUrl: prof?.href ?? null, messages, avatarUrl, seen };
    });
  }
}

/**
 * Antwortet direkt in einer bestehenden Unterhaltung. Jemand wartet darauf: kein Tippen mit Pausen,
 * keine festen Wartezeiten, kein erneutes Laden, wenn die Unterhaltung schon offen ist.
 * Die Schutzpausen zwischen Kampagnen-Aktionen bleiben davon unberührt.
 */
export function replyInThread(url: string, text: string): Promise<StepResult> {
  return exclusive(async () => {
    if (!THREAD_URL.test(url)) return { kind: "fail", detail: "Das ist keine LinkedIn-Unterhaltung. Bitte öffne die Unterhaltung in der Inbox noch einmal." };
    const page = await getPage();
    const idOf = (u: string) => THREAD_URL.exec(u)?.[1];
    if (idOf(page.url()) !== idOf(url)) await page.goto(url, { waitUntil: "domcontentloaded" });
    const form = page.locator("main form.msg-form, main .msg-form").first();
    const box = form.locator("div[role=textbox][contenteditable=true]").first();
    // statt fester Wartezeit: sobald das Feld da ist, geht es los
    await box.waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});
    const danger = await detectDanger(page);
    if (danger) return { kind: "pause", detail: danger };
    if (!(await box.isVisible().catch(() => false))) return { kind: "fail", detail: "Die Nachricht konnte nicht geschrieben werden. Bitte versuche es später noch einmal." };
    await typeFast(box, text);
    const failed = await submitTypedMessage(form, box, true);
    if (failed) return failed;
    const after = await detectDanger(page);
    if (after) return { kind: "pause", detail: after };
    return { kind: "done" };
  }, true);
}

/** Welche Nachricht in der Unterhaltung gemeint ist: Text, und wie viele gleiche Texte danach noch kommen (von unten gezählt). */
export interface ReactTarget { text: string; fromEnd: number }

/** Findet das Listenelement einer Nachricht auf der LinkedIn-Seite. */
async function findMessageItem(page: Page, t: ReactTarget): Promise<Locator | null> {
  const norm = (x: string) => x.replace(/\s+/g, " ").trim();
  const items = page.locator("li.msg-s-message-list__event, .msg-s-message-list li");
  const n = await items.count();
  const hits: number[] = [];
  const want = norm(t.text);
  for (let i = 0; i < n; i++) {
    const body = await items.nth(i).locator('.msg-s-event-listitem__body, [class*="event-listitem__body"]').first().innerText({ timeout: 1000 }).catch(() => "");
    if (body && norm(body) === want) hits.push(i);
  }
  const idx = hits[hits.length - 1 - t.fromEnd] ?? hits[hits.length - 1];
  return idx === undefined ? null : items.nth(idx);
}

/**
 * Setzt oder nimmt eine Emoji-Reaktion auf eine einzelne Nachricht zurück: Nachricht überfahren,
 * „Reaktion hinzufügen“ öffnen, Emoji wählen. Zum Zurücknehmen wird dasselbe Emoji unter der Nachricht angeklickt.
 */
export function reactToMessage(url: string, target: ReactTarget, emoji: string, on: boolean): Promise<StepResult> {
  if (driver) return driver.reactToMessage?.(url, target, emoji, on) ?? Promise.resolve({ kind: "done" });
  return exclusive(async () => {
    if (!THREAD_URL.test(url)) return { kind: "fail", detail: "Das ist keine LinkedIn-Unterhaltung. Bitte öffne die Unterhaltung in der Inbox noch einmal." };
    const page = await getPage();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await human(2000, 4000);
    const danger = await detectDanger(page);
    if (danger) return { kind: "pause", detail: danger };
    return reactOnPage(page, target, emoji, on);
  });
}

/** Der Teil auf der geöffneten Unterhaltung (ohne Navigation, damit er sich mit einer Attrappe testen lässt). */
export async function reactOnPage(page: Page, target: ReactTarget, emoji: string, on: boolean): Promise<StepResult> {
    const item = await findMessageItem(page, target);
    if (!item) return { kind: "fail", detail: "Die Nachricht wurde in der Unterhaltung nicht gefunden, vielleicht liegt sie zu weit oben. Bitte reagiere direkt in LinkedIn." };
    await item.scrollIntoViewIfNeeded().catch(() => {});
    await item.hover();
    await human(500, 1200);
    const chip = item.locator(`[class*="reaction"]:not([class*="trigger"]):not([class*="toolbar"]):not(:has([class*="reaction"]))`).filter({ hasText: emoji }).first();
    if (!on) {
      if (!(await chip.isVisible().catch(() => false))) return { kind: "done", detail: "Reaktion war schon weg", counts: false };
      await chip.click();
    } else {
      const trigger = await firstVisible(
        item.getByRole("button", { name: /reaktion|react/i }),
        item.locator('button[class*="reaction-trigger"], button[class*="reaction"][class*="button"]'),
      );
      if (!trigger) return { kind: "fail", detail: "Bei dieser Nachricht ließ sich keine Reaktion setzen. Bitte reagiere direkt in LinkedIn." };
      await trigger.click();
      await human(600, 1400);
      const pick = await firstVisible(
        page.getByRole("button", { name: new RegExp(emoji) }),
        page.locator(`[role=dialog] button, [role=menu] button, [class*="reaction"] button, [class*="emoji"] button`).filter({ hasText: emoji }),
      );
      if (!pick) return { kind: "fail", detail: `Das Emoji ${emoji} gibt es bei LinkedIn gerade nicht. Bitte wähle ein anderes.` };
      await pick.click();
    }
  await human(1200, 2500);
  const after = await detectDanger(page);
  if (after) return { kind: "pause", detail: after };
  const shown = await chip.isVisible().catch(() => false);
  return shown === on ? { kind: "done" } : { kind: "fail", detail: on ? "Reaktion nicht bestätigt, bitte in LinkedIn prüfen" : "Reaktion ist noch da, bitte in LinkedIn prüfen" };
}
