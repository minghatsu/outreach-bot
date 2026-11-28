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
import { DATA_DIR } from "./db.ts";
import type { StepResult } from "./types.ts";

let context: BrowserContext | null = null;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const human = (min = 800, max = 2500) => sleep(min + Math.random() * (max - min));

export async function getContext(): Promise<BrowserContext> {
  if (context) return context;
  const channel = process.env.BROWSER_CHANNEL === "chromium" ? undefined : "chrome";
  context = await chromium.launchPersistentContext(path.join(DATA_DIR, "browser-profile"), {
    headless: false,
    channel,
    viewport: null,
    locale: "de-DE",
    args: ["--start-maximized"],
  });
  context.on("close", () => (context = null));
  return context;
}

async function getPage(): Promise<Page> {
  const ctx = await getContext();
  return ctx.pages()[0] ?? (await ctx.newPage());
}

export async function closeBrowser(): Promise<void> {
  await context?.close();
  context = null;
}

/** Öffnet LinkedIn, damit du dich einmal selbst anmelden kannst. */
export async function openLogin(): Promise<void> {
  const page = await getPage();
  await page.goto("https://www.linkedin.com/login");
}

export async function isLoggedIn(): Promise<boolean> {
  const page = await getPage();
  await page.goto("https://www.linkedin.com/feed/", { waitUntil: "domcontentloaded" });
  await human();
  return !/\/login|\/authwall|\/checkpoint/.test(page.url());
}

/** Erkennt Warnzeichen von LinkedIn. Dann soll der ganze Planer pausieren. */
async function detectDanger(page: Page): Promise<string | null> {
  const url = page.url();
  if (/\/checkpoint|\/challenge|\/authwall|\/login/.test(url)) {
    return `LinkedIn verlangt eine Prüfung oder Anmeldung (${url}). Bitte im Browserfenster erledigen.`;
  }
  const text = (await page.locator("body").innerText().catch(() => "")).toLowerCase();
  const warnings = [
    "weekly invitation limit",
    "wöchentliche einladungslimit",
    "wöchentliches limit",
    "you've reached the weekly",
    "sie haben das wöchentliche",
    "unusual activity",
    "ungewöhnliche aktivität",
    "restricted",
    "eingeschränkt",
  ];
  const hit = warnings.find((w) => text.includes(w));
  return hit ? `LinkedIn-Warnung erkannt („${hit}“). Planer pausiert.` : null;
}

async function openProfile(page: Page, url: string): Promise<StepResult | null> {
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
  for (const ch of text) {
    await target.page().keyboard.type(ch, { delay: 30 + Math.random() * 90 });
  }
}

export type ConnectionState = "connected" | "pending" | "not_connected" | "unknown";

export async function connectionState(page: Page): Promise<ConnectionState> {
  const card = topCard(page);
  if (await firstVisible(card.getByRole("button", { name: /ausstehend|pending/i }))) return "pending";
  const degree = (await card.innerText().catch(() => "")).match(/·\s*(1\.|1st)/i);
  if (degree) return "connected";
  if (await firstVisible(card.getByRole("button", { name: /vernetzen|connect/i }))) return "not_connected";
  return "unknown";
}

export async function visitProfile(url: string): Promise<StepResult> {
  const page = await getPage();
  const r = await openProfile(page, url);
  return r ?? { kind: "done" };
}

export async function sendInvite(url: string, note?: string): Promise<StepResult> {
  const page = await getPage();
  const r = await openProfile(page, url);
  if (r) return r;

  const state = await connectionState(page);
  if (state === "connected") return { kind: "done", detail: "bereits vernetzt" };
  if (state === "pending") return { kind: "done", detail: "Einladung bereits ausstehend" };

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
  if (!connect) return { kind: "skip", detail: "Kein Vernetzen-Knopf gefunden (evtl. nur Folgen möglich)" };
  await connect.click();
  await human();

  const dialog = page.getByRole("dialog");
  if (note) {
    const addNote = await firstVisible(dialog.getByRole("button", { name: /notiz|add a note/i }));
    if (addNote) {
      await addNote.click();
      await human();
      const box = dialog.locator("textarea").first();
      await typeHuman(box, note.slice(0, 300)); // LinkedIn erlaubt max. 300 Zeichen
      await human();
    }
  }
  const send = await firstVisible(
    dialog.getByRole("button", { name: /^(senden|send)$/i }),
    dialog.getByRole("button", { name: /ohne notiz senden|send without a note/i }),
  );
  if (!send) return { kind: "fail", detail: "Senden-Knopf im Einladungsdialog nicht gefunden" };
  await send.click();
  await human(2000, 4000);

  const danger = await detectDanger(page);
  if (danger) return { kind: "pause", detail: danger };
  return { kind: "done" };
}

export async function isConnected(url: string): Promise<StepResult & { connected?: boolean }> {
  const page = await getPage();
  const r = await openProfile(page, url);
  if (r) return r;
  const state = await connectionState(page);
  return { kind: "done", connected: state === "connected" };
}

export async function sendMessage(url: string, text: string): Promise<StepResult> {
  const page = await getPage();
  const r = await openProfile(page, url);
  if (r) return r;

  const msgBtn = await firstVisible(topCard(page).getByRole("button", { name: /nachricht|message/i }),
    topCard(page).getByRole("link", { name: /nachricht|message/i }));
  if (!msgBtn) return { kind: "skip", detail: "Kein Nachricht-Knopf (nicht vernetzt?)" };
  await msgBtn.click();
  await human(1500, 3000);

  const box = page.locator("div[role=textbox][contenteditable=true]").last();
  if (!(await box.isVisible().catch(() => false))) {
    return { kind: "fail", detail: "Nachrichtenfeld nicht gefunden" };
  }
  await typeHuman(box, text);
  await human();
  const send = await firstVisible(page.getByRole("button", { name: /^(senden|send)$/i }));
  if (!send) return { kind: "fail", detail: "Senden-Knopf im Nachrichtenfenster nicht gefunden" };
  await send.click();
  await human(1500, 3000);
  // Chatfenster wieder schließen
  const close = await firstVisible(page.getByRole("button", { name: /schließen|close your conversation/i }));
  await close?.click().catch(() => {});

  const danger = await detectDanger(page);
  if (danger) return { kind: "pause", detail: danger };
  return { kind: "done" };
}

/**
 * Prüft, ob in der Unterhaltung mit dieser Person die letzte Nachricht von ihr stammt.
 * Einfache Variante über das Messaging-Postfach: sucht nach dem Namen und liest die Vorschau.
 */
export async function hasReplied(fullName: string, myName: string): Promise<boolean> {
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
