import test from "node:test";
import assert from "node:assert/strict";
import { chromium, type Page } from "playwright";
import { existsSync } from "node:fs";
import { blockReason, brokenChecks, guardNotes, runChecks, saveResults, probePage, runSelfTest, watchdogRouter } from "./watchdog.ts";
import { guardStatus } from "./protection.ts";
import { isPaused, resume } from "./engine.ts";
import { getAccountSetting, setAccountSetting } from "./db.ts";

type Br = Awaited<ReturnType<typeof chromium.launch>>;
async function launch(t: test.TestContext): Promise<Br | null> {
  const exe = ["/opt/pw-browsers/chromium"].find((x) => existsSync(x));
  try { return await chromium.launch(exe ? { executablePath: exe } : {}); }
  catch { t.skip("Kein Browser installiert (z. B. in der Prüfung auf GitHub)"); return null; }
}

// Nachgebaute LinkedIn-Seiten: "gut" = wie bisher, "neu" = LinkedIn hat Klassen und Beschriftungen umbenannt
const PAGES = {
  gut: {
    inbox: `<main><ul><li class="msg-conversation-listitem"><a href="/messaging/thread/2-abc/">Anna</a></li></ul></main>`,
    thread: `<main><div class="msg-s-message-list"><ul><li class="msg-s-message-list__event">Hallo<button class="msg-reactions-reaction-trigger">+</button></li></ul></div>
      <form class="msg-form"><div role=textbox contenteditable=true></div><button class="msg-form__send-button">Senden</button></form></main>`,
    sent: `<main><ul><li><a href="/in/anna/">Anna</a><button aria-label="Einladung zurückziehen">x</button></li></ul></main>`,
    profile: `<main><h1>Ich</h1><section><button>Mehr</button></section></main>`,
  },
  neu: {
    inbox: `<main><ul><li class="x1"><a href="/messaging/thread/2-abc/">Anna</a></li></ul></main>`,
    thread: `<main><div class="msg-s-message-list"><ul><li class="msg-s-message-list__event">Hallo</li></ul></div>
      <form class="msg-form"><div class="neues-feld" contenteditable=true></div><button class="neu-knopf">Los</button></form></main>`,
    sent: `<main><ul><li><a href="/in/anna/">Anna</a><button aria-label="Entfernen">x</button></li></ul></main>`,
    profile: `<main><h1>Ich</h1><section><button>Mehr</button></section></main>`,
  },
};

function fakeGo(page: Page, set: Record<string, string>) {
  return async (url: string) => {
    const kind = url.includes("/messaging/thread/") ? "thread" : url.includes("invitation-manager") ? "sent" : url.includes("/in/me") ? "profile" : "inbox";
    await page.setContent(set[kind]);
    return page;
  };
}
const status = (r: { id: string; status: string }[], id: string) => r.find((x) => x.id === id)?.status;

test("unveränderte Seiten: alles in Ordnung, nichts angehalten", async (t) => {
  const br = await launch(t); if (!br) return;
  try {
    const page = await br.newPage();
    const r = await runChecks(fakeGo(page, PAGES.gut), 0);
    assert.equal(r.length, 6);
    assert.ok(r.every((x) => x.status === "ok"), JSON.stringify(r));
    saveResults(r);
    assert.equal(blockReason("message"), null);
    assert.deepEqual(guardNotes(), []);
  } finally { await br.close(); }
});

test("umgebaute Seiten: nur die betroffenen Aktionen stehen, Klartext, Push nur einmal", async (t) => {
  const br = await launch(t); if (!br) return;
  try {
    const page = await br.newPage();
    // Ist die Liste umgebaut, lässt sich nicht sehen, was ungelesen ist: dann wird keine Unterhaltung geöffnet (Verlauf-Prüfung hier direkt)
    const r = await runChecks(fakeGo(page, PAGES.neu), 0);
    assert.equal(status(r, "message-box"), "unknown");
    await page.setContent(PAGES.neu.thread);
    const thread = await probePage(page, "thread");
    for (let i = r.length - 1; i >= 0; i--) if (thread.some((x) => x.id === r[i].id)) r.splice(i, 1);
    r.push(...thread);
    assert.equal(status(r, "inbox-list"), "broken");
    assert.equal(status(r, "message-box"), "broken");
    assert.equal(status(r, "reaction"), "broken");
    assert.equal(status(r, "withdraw-button"), "broken");
    assert.equal(status(r, "profile-card"), "ok");
    const first = saveResults(r);
    assert.equal(first.newlyBroken.length, 4);
    assert.equal(saveResults(r).newlyBroken.length, 0, "am nächsten Tag keine neue Meldung für denselben Ausfall");
    assert.match(blockReason("message")!, /Nachrichtenfeld.*umgebaut.*LinkedIn-Nachrichten senden.*angehalten/);
    assert.ok(blockReason("withdraw"));
    assert.ok(blockReason("react"));
    assert.ok(blockReason("inbox"));
    assert.equal(blockReason("invite"), null, "Einladen bleibt unberührt");
    assert.equal(blockReason("visit"), null);
    // erscheint auf der Übersicht
    assert.ok(guardStatus().notes.some((n) => /Nachrichtenfeld/.test(n)));
    // Freigabe durch Sascha (falls der Wächter irrt), später wieder zurücknehmen
    setAccountSetting("watchdog", { ...getAccountSetting<object>("watchdog", {}), ignore: ["message-box"] });
    assert.equal(blockReason("message"), null);
    assert.ok(!brokenChecks().some((c) => c.id === "message-box"));
    // LinkedIn wird repariert: nächster Test hebt die Sperre auf
    const fixed = await runChecks(fakeGo(page, PAGES.gut), 0);
    saveResults(fixed);
    assert.equal(blockReason("withdraw"), null);
  } finally { await br.close(); }
});

test("leere Konten: nichts zum Prüfen heißt „unbekannt“, nie Fehler", async (t) => {
  const br = await launch(t); if (!br) return;
  try {
    const page = await br.newPage();
    const leer = { inbox: "<main></main>", thread: "<main></main>", sent: "<main></main>", profile: "<main></main>" };
    const r = await runChecks(fakeGo(page, leer), 0);
    assert.ok(r.every((x) => x.status === "unknown"), JSON.stringify(r));
    await page.setContent(PAGES.gut.thread);
    assert.equal(status(await probePage(page, "thread"), "message-box"), "ok");
  } finally { await br.close(); }
});

test("Fehlalarm durch Ladezeit: nach kurzer Pause wird neu geprüft", async (t) => {
  const br = await launch(t); if (!br) return;
  try {
    const page = await br.newPage();
    const go = async (url: string) => {
      const kind = url.includes("/messaging/thread/") ? "thread" : url.includes("invitation-manager") ? "sent" : url.includes("/in/me") ? "profile" : "inbox";
      // Die Liste baut sich erst eine halbe Sekunde später auf
      await page.setContent(kind === "inbox" ? PAGES.neu.inbox : PAGES.gut[kind]);
      if (kind === "inbox") setTimeout(() => void page.setContent(PAGES.gut.inbox).catch(() => {}), 300);
      return page;
    };
    const r = await runChecks(go, 900);
    assert.equal(status(r, "inbox-list"), "ok");
  } finally { await br.close(); }
});

test("Anmeldung oder Warnung von LinkedIn: keine Funktionssperre, aber der Planer hält an wie überall", async () => {
  resume();
  saveResults([{ id: "message-box", label: "Nachrichtenfeld", status: "ok" }]);
  const s = await runSelfTest(async () => ({ danger: "LinkedIn verlangt eine Prüfung" }));
  assert.match(s.note ?? "", /Nicht geprüft/);
  assert.equal(blockReason("message"), null);
  assert.equal(isPaused().paused, true);
  assert.ok(s.tried, "der Versuch ist vermerkt, damit nicht alle 30 Minuten neu geladen wird");
  resume();
});

test("eine Stelle, die gestern umgebaut war und heute nicht prüfbar ist, bleibt gesperrt", () => {
  setAccountSetting("watchdog", { ...getAccountSetting<object>("watchdog", {}), ignore: [] });
  saveResults([{ id: "message-box", label: "Nachrichtenfeld", status: "broken" }]);
  saveResults([{ id: "message-box", label: "Nachrichtenfeld", status: "unknown", detail: "Keine Unterhaltung zum Prüfen" }]);
  assert.ok(blockReason("message"));
  saveResults([{ id: "message-box", label: "Nachrichtenfeld", status: "ok" }]);
  assert.equal(blockReason("message"), null);
});

test("Weboberfläche: Ergebnis lesen und Prüfstelle freigeben", async () => {
  saveResults([{ id: "reaction", label: "Reaktionen auf Nachrichten", status: "broken" }]);
  const call = async (method: "get" | "post", path: string, body?: unknown) => {
    const layer = watchdogRouter.stack.find((l) => l.route?.path === path && (l.route as unknown as Record<string, boolean>)[method]);
    assert.ok(layer, path);
    let out: unknown;
    await layer!.route!.stack[0].handle({ body } as never, { json: (x: unknown) => (out = x), status: () => ({ json: (x: unknown) => (out = x) }) } as never, () => {});
    return out as { checks: { id: string; ignored: boolean; actions: string[] }[] };
  };
  const v = await call("get", "/api/watchdog");
  assert.deepEqual(v.checks[0].actions, ["Reaktionen auf Nachrichten"]);
  assert.equal(v.checks[0].ignored, false);
  assert.equal((await call("post", "/api/watchdog/ignore", { id: "reaction" })).checks[0].ignored, true);
  assert.equal(blockReason("react"), null);
  assert.equal((await call("post", "/api/watchdog/ignore", { id: "reaction", on: false })).checks[0].ignored, false);
  assert.ok(blockReason("react"));
});

test("„Mit Eingabetaste senden“ (kein Senden-Knopf auf LinkedIn) ist kein Fehlalarm", async (t) => {
  const br = await launch(t); if (!br) return;
  try {
    const page = await br.newPage();
    const ohneKnopf = { ...PAGES.gut, thread: PAGES.gut.thread.replace(/<button class="msg-form__send-button">Senden<\/button>/, "") };
    const r = await runChecks(fakeGo(page, ohneKnopf), 0);
    assert.ok(r.every((x) => x.status === "ok"), JSON.stringify(r));
    saveResults(r);
    assert.equal(blockReason("message"), null);
  } finally { await br.close(); }
});

test("alte Ergebnisse zu entfernten Prüfstellen sperren nichts und stören nicht", () => {
  setAccountSetting("watchdog", { at: new Date().toISOString(), checks: [{ id: "message-send", label: "Senden-Knopf", status: "broken" }], ignore: ["message-send"] });
  assert.equal(blockReason("message"), null);
  assert.deepEqual(guardNotes(), []);
});

test("eine wartende direkte Antwort geht vor: der Test macht Platz, ohne Sperre und ohne Pause", async () => {
  resume();
  const s0 = await runSelfTest(async () => ({ danger: "__platz-machen" }));
  assert.equal(s0.note ?? "", "");
  assert.equal(isPaused().paused, false);
});

test("ungelesene Unterhaltungen werden nie geöffnet, nur eine gelesene", async (t) => {
  const br = await launch(t); if (!br) return;
  try {
    const page = await br.newPage();
    const opened: string[] = [];
    const inbox = (items: string) => `<main><ul>${items}</ul></main>`;
    const unread = `<li class="msg-conversation-listitem"><span class="notification-badge--show"></span><a href="/messaging/thread/2-neu/">Neu</a></li>`;
    const read = `<li class="msg-conversation-listitem"><a href="/messaging/thread/2-alt/">Alt</a></li>`;
    const go = async (url: string) => {
      const kind = url.includes("/messaging/thread/") ? "thread" : url.includes("invitation-manager") ? "sent" : url.includes("/in/me") ? "profile" : "inbox";
      if (kind === "thread") opened.push(url);
      await page.setContent(kind === "inbox" ? inbox(unread + read) : PAGES.gut[kind]);
      return page;
    };
    await runChecks(go, 0);
    assert.deepEqual(opened, ["https://www.linkedin.com/messaging/thread/2-alt/"]);
    opened.length = 0;
    const go2 = async (url: string) => { const p = await go(url); if (!url.includes("thread") && !url.includes("invitation") && !url.includes("/in/me")) await p.setContent(inbox(unread)); return p; };
    const r = await runChecks(go2, 0);
    assert.deepEqual(opened, []);
    assert.equal(status(r, "message-box"), "unknown");
  } finally { await br.close(); }
});
