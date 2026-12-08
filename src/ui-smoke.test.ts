// Browser-Test der Oberfläche auf PC- und Handy-Größe: keine Konsolenfehler, kein seitliches Scrollen, Hauptwege laufen.
// Startet den echten Server mit leerer temporärer Datenbank (Planer pausiert, keine Aktion nach außen).
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium, type Browser } from "playwright";

const PORT = 3400 + Math.floor(Math.random() * 400);
const BASE = `http://127.0.0.1:${PORT}`;
const dir = mkdtempSync(path.join(tmpdir(), "outreach-ui-"));
let server: ChildProcess | undefined;
let br: Browser | undefined;
let reason = "";

const j = async (p: string, body?: unknown, method = "POST") =>
  (await fetch(BASE + p, { method, headers: { "content-type": "application/json", "x-outreach": "1" }, body: body === undefined ? undefined : JSON.stringify(body) })).json();

before(async () => {
  const exe = ["/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell", "/opt/pw-browsers/chromium"].find((x) => existsSync(x));
  try { br = await chromium.launch(exe ? { executablePath: exe } : {}); }
  catch { reason = "Kein Browser installiert (z. B. in der Prüfung auf GitHub)"; return; }
  server = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
    env: { ...process.env, DATA_DIR: dir, PORT: String(PORT), MAIL_USER: "", MAIL_PASSWORD: "" }, stdio: "ignore",
  });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(BASE + "/api/status")).ok) break; } catch { /* noch nicht bereit */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  await j("/api/pause");
  await fetch(BASE + "/api/contacts/import", { method: "POST", headers: { "content-type": "text/csv", "x-outreach": "1" },
    body: "first_name,last_name,company,position,linkedin_url,email\nAnna,Weber,Nordlicht,Chefin,https://www.linkedin.com/in/anna-weber,anna@nordlicht.de\nJonas,Keller,Keller GmbH,Inhaber,https://www.linkedin.com/in/jonas-keller,jonas@keller.de\n" });
  const c = await j("/api/campaigns", { name: "Testkampagne", steps: [{ type: "visit" }, { type: "invite", note: "Hallo {{firstName}}" }, { type: "wait", days: 2 }, { type: "message", text: "Hi {{firstName}}" }] });
  await j(`/api/campaigns/${c.id}/enroll`, { contactIds: [1, 2] });
  // Eine LinkedIn-Unterhaltung mit Anna (für Inbox-Tests am PC und am Handy)
  const raw = new DatabaseSync(path.join(dir, "outreach.db"));
  raw.exec("PRAGMA busy_timeout = 5000");
  raw.prepare("INSERT INTO inbox_conversations (channel, thread_key, contact_id, counterpart_name, thread_url, last_at, last_snippet, last_direction, unread) VALUES ('linkedin', 'li:smoke1', 1, 'Anna Weber', 'https://www.linkedin.com/messaging/thread/smoke1/', datetime('now', '-1 hour'), 'Gern, erzähl mir mehr.', 'in', 1)").run();
  raw.prepare("INSERT INTO inbox_messages (conversation_id, external_id, direction, sender_name, body, at) VALUES (1, 'smoke-m1', 'in', 'Anna Weber', 'Gern, erzähl mir mehr.', datetime('now', '-1 hour'))").run();
  raw.close();
});
after(() => {
  server?.kill();
  void br?.close();
  rmSync(dir, { recursive: true, force: true });
});

const PAGES = ["", "contacts.html", "blocklist.html", "campaigns.html", "campaigns.html#k1", "campaigns.html#neu", "queue.html", "settings.html", "team.html", "finder.html", "ai.html", "integrations.html", "email.html", "mail.html", "inbox.html", "reports.html", "start.html", "help.html", "calendar.html", "login.html", "offline.html", "m/"];
const SIZES = [["PC", 1440, 900], ["Handy", 390, 844]] as const;

for (const [name, w, h] of SIZES) {
  test(`Seiten laden ohne Fehler und ohne seitliches Scrollen (${name})`, async (t) => {
    if (!br) return t.skip(reason);
    const ctx = await br.newContext({ viewport: { width: w, height: h }, isMobile: name === "Handy" });
    await ctx.addInitScript("try{localStorage.setItem('ob-desktop','1')}catch(e){}");
    const p = await ctx.newPage();
    const errs: string[] = [];
    p.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
    p.on("pageerror", (e) => errs.push(e.message));
    for (const pg of PAGES) {
      errs.length = 0;
      await p.goto(`${BASE}/${pg}`, { waitUntil: "networkidle" });
      await p.waitForTimeout(250);
      assert.deepEqual(errs, [], `Konsolenfehler auf /${pg} (${name})`);
      if (!pg.startsWith("m/")) {
        const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        assert.ok(over <= 1, `/${pg} (${name}) scrollt seitlich um ${over}px`);
      }
    }
    await ctx.close();
  });
}

// Barrierefreiheit (Grundprüfung ohne Zusatzpaket): jede Seite hat eine Überschrift, einen Hauptbereich,
// Namen für alle Felder, Knöpfe und Links, und Tastatur-Hilfen (Sprunglink, Strg+K).
for (const [name, w, h] of SIZES) {
  test(`Barrierefreiheit: Namen, Überschrift, Hauptbereich (${name})`, async (t) => {
    if (!br) return t.skip(reason);
    const ctx = await br.newContext({ viewport: { width: w, height: h }, isMobile: name === "Handy" });
    await ctx.addInitScript("try{localStorage.setItem('ob-desktop','1')}catch(e){}");
    const p = await ctx.newPage();
    for (const pg of PAGES.filter((x) => !x.startsWith("m/"))) {
      await p.goto(`${BASE}/${pg}`, { waitUntil: "networkidle" });
      await p.waitForTimeout(300);
      // als Text übergeben: tsx fügt sonst Hilfsfunktionen ein, die im Browser fehlen
      const bad = await p.evaluate(`(() => {
        const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
        const named = (e) => (e.getAttribute("aria-label") || e.getAttribute("aria-labelledby") || e.getAttribute("title") || e.innerText || e.textContent || "").trim()
          || !!e.querySelector("img[alt]:not([alt=''])");
        const out = [];
        if (!document.querySelector("main, [role=main]")) out.push("kein Hauptbereich");
        if (!document.querySelector("h1")) out.push("keine Überschrift 1");
        for (const e of document.querySelectorAll("button, a[href], summary")) if (vis(e) && !named(e)) out.push("ohne Namen: " + e.tagName + "." + e.className);
        for (const e of document.querySelectorAll("input:not([type=hidden]), select, textarea")) {
          if (vis(e) && !(e.labels && e.labels.length) && !e.getAttribute("aria-label") && !e.getAttribute("aria-labelledby") && !e.getAttribute("title")) out.push("Feld ohne Namen: #" + (e.id || e.name));
        }
        return out;
      })()`);
      assert.deepEqual(bad, [], `/${pg} (${name})`);
    }
    await ctx.close();
  });
}

test("Barrierefreiheit: Sprunglink und Befehlsleiste per Tastatur (PC)", async (t) => {
  if (!br) return t.skip(reason);
  const p = await (await br.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await p.goto(BASE + "/", { waitUntil: "networkidle" });
  await p.locator(".ob-skip").waitFor({ state: "attached" });
  await p.keyboard.press("Tab");
  assert.match(await p.evaluate("document.activeElement?.textContent ?? ''") as string, /Zum Inhalt springen/);
  await p.keyboard.press("Control+k");
  assert.ok(await p.locator("dialog.ob-pal").isVisible());
  await p.keyboard.type("kalender");
  assert.equal(await p.locator("dialog.ob-pal li[aria-selected=true]").innerText().then((x) => x.split("\n")[0]), "Kalender");
  await p.keyboard.press("Escape");
  await p.locator("dialog.ob-pal").waitFor({ state: "detached" });
  await p.context().close();
});

test("Übersicht zeigt Aufgaben, Kennzahlen und Kampagnen", async (t) => {
  if (!br) return t.skip(reason);
  const p = await (await br.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await p.goto(BASE + "/", { waitUntil: "networkidle" });
  assert.match(await p.locator("#todo").innerText(), /pausiert/);
  await p.locator("#todo #btnRun").click();
  await p.waitForTimeout(600);
  assert.equal(await p.locator("#kpis .kpi").count(), 3);
  assert.match(await p.locator("#campTable").innerText(), /Testkampagne/);
  await p.locator("#foldQuota summary").click();
  assert.ok(await p.locator("#quotas .quota").first().isVisible());
  await p.context().close();
});

test("Kampagnen-Detail zeigt die Kontakte (PC)", async (t) => {
  if (!br) return t.skip(reason);
  const p = await (await br.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await p.goto(BASE + "/campaigns.html#k1", { waitUntil: "networkidle" });
  await p.waitForSelector("text=Anna Weber");
  assert.ok(await p.getByText("Jonas Keller").first().isVisible());
  await p.context().close();
});

for (const [name, w, h] of SIZES) {
  test(`Kontakte: Liste, Filter und Seitenpanel (${name})`, async (t) => {
    if (!br) return t.skip(reason);
    const p = await (await br.newContext({ viewport: { width: w, height: h } })).newPage();
    await p.goto(BASE + "/contacts.html", { waitUntil: "networkidle" });
    assert.equal(await p.locator("#rows tr[data-open]").count(), 2);
    assert.equal(await p.locator("#filters").isHidden(), true);
    await p.locator("#btnFilter").click();
    assert.ok(await p.locator("#fStatus").isVisible());
    await p.locator("#q").fill("anna");
    // die Suche wartet kurz auf eine Eingabepause (bei 10.000 Kontakten nicht bei jedem Tastendruck filtern)
    await p.waitForFunction(() => document.querySelectorAll("#rows tr[data-open]").length === 1);
    assert.equal(await p.locator("#rows tr[data-open]").count(), 1);
    await p.locator("#rows tr[data-open]").first().click();
    await p.waitForSelector("#panel.open");
    assert.match(await p.locator("#pBody").innerText(), /Anna Weber/);
    await p.locator("#pClose").click();
    await p.waitForSelector("#panel:not(.open)");
    await p.context().close();
  });
}

for (const [name, w, h] of SIZES) {
  test(`Kampagnen-Editor: Aufklappen, Sortieren, Rückgängig, Autospeichern, Anlegen (${name})`, async (t) => {
    if (!br) return t.skip(reason);
    const ctx = await br.newContext({ viewport: { width: w, height: h }, hasTouch: name === "Handy" });
    await ctx.addInitScript("try{localStorage.setItem('ob-desktop','1')}catch(e){}");
    const p = await ctx.newPage();
    const errs: string[] = [];
    p.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
    p.on("pageerror", (e) => errs.push(e.message));
    await p.goto(BASE + "/campaigns.html#neu-mail", { waitUntil: "networkidle" });
    const rows = () => p.locator("#steps .stp");
    assert.equal(await rows().count(), 5, "Vorlage Nur E-Mail: 3 Mails und 2 Wartezeiten");
    assert.equal(await p.locator("#steps .stp-body").count(), 0, "zu Beginn ist alles zugeklappt");
    // Aufklappen: immer nur ein Schritt offen
    await p.locator('#steps [data-open="0"]').click();
    assert.equal(await p.locator("#steps .stp-body").count(), 1);
    await p.locator('#steps [data-open="2"]').click();
    assert.equal(await p.locator("#steps .stp-body").count(), 1);
    assert.equal(await p.locator('#steps .stp[data-i="2"] .stp-body').count(), 1);
    // Tippen: Zusammenfassung und Vorschau ziehen mit, Fokus bleibt im Feld
    const subj = p.locator('#steps .stp-body input[data-k="subject"]');
    await subj.fill("Neuer Betreff");
    assert.match(await p.locator('#steps .stp[data-i="2"] .sum').innerText(), /Neuer Betreff/);
    assert.match(await p.locator("#preview").innerText(), /Neuer Betreff/);
    assert.equal(await p.evaluate(() => document.activeElement?.getAttribute("data-k")), "subject");
    await p.locator("#cName").fill("Editor-Test");
    // Autospeichern mit sichtbarem Status
    await p.waitForFunction(() => /Entwurf gespeichert/.test(document.querySelector("#saveSt")?.textContent ?? ""));
    // Sortieren über das Menü
    await p.locator('#steps .stp[data-i="0"] .stp-more > summary').click();
    await p.locator('#steps .stp[data-i="0"] [data-down]').click();
    assert.match(await p.locator('#steps .stp[data-i="0"]').innerText(), /Warten/, "Erste Mail und Wartezeit tauschen");
    // Sortieren per Ziehen am Griff (Zeiger-Ereignisse, gleiche Wege wie Finger)
    const g = await p.locator('#steps [data-grip="1"]').boundingBox();
    const tg = await p.locator('#steps .stp[data-i="3"]').boundingBox();
    assert.ok(g && tg);
    await p.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await p.mouse.down();
    await p.mouse.move(g.x + g.width / 2, g.y + 10, { steps: 3 });
    await p.mouse.move(g.x + g.width / 2, tg.y + tg.height - 4, { steps: 8 });
    await p.mouse.up();
    assert.match(await p.locator('#steps .stp[data-i="2"]').innerText(), /Warten/, "Erste Mail wurde hinter die zweite Wartezeit gezogen");
    assert.match(await p.locator('#steps .stp[data-i="3"]').innerText(), /E-Mail/);
    // Entfernen mit Rückgängig
    const n0 = await rows().count();
    await p.locator('#steps .stp[data-i="4"] .stp-more > summary').click();
    await p.locator('#steps .stp[data-i="4"] [data-rm]').click();
    assert.equal(await rows().count(), n0 - 1);
    await p.locator(".ob-toast-act").click();
    assert.equal(await rows().count(), n0);
    // Entwurf übersteht das Neuladen
    await p.waitForFunction(() => /Entwurf gespeichert/.test(document.querySelector("#saveSt")?.textContent ?? ""));
    await p.goto(BASE + "/campaigns.html#neu", { waitUntil: "networkidle" });
    await p.reload({ waitUntil: "networkidle" });
    assert.match(await p.locator("#draftBar").innerText(), /Editor-Test/);
    // Solange der gefundene Entwurf nicht entschieden ist, wird er nicht überschrieben
    await p.locator("#cName").fill("Etwas anderes");
    assert.match(await p.locator("#saveSt").innerText(), /Noch nicht gespeichert/);
    assert.match(await p.evaluate(() => localStorage.getItem("ob-campaign-draft-v1") ?? ""), /Editor-Test/);
    await p.locator("#draftUse").click();
    assert.equal(await p.locator("#cName").inputValue(), "Editor-Test");
    assert.equal(await rows().count(), n0);
    // Anlegen: der Knopf im Daumenbereich (Handy) bzw. oben (PC)
    const btn = p.locator(name === "Handy" ? "#saveM" : "#save");
    assert.ok(await btn.isVisible());
    if (name === "Handy") assert.ok((await btn.boundingBox())!.y > h - 100, "Hauptknopf unten im Daumenbereich");
    await btn.click();
    await p.waitForSelector("text=Editor-Test");
    assert.equal(await p.evaluate(() => localStorage.getItem("ob-campaign-draft-v1")), null, "Entwurf ist nach dem Anlegen weg");
    assert.deepEqual(errs, []);
    await ctx.close();
  });
}

test("Neue Mail ohne Postfach: freundlicher Hinweis statt Konsolenfehler", async (t) => {
  if (!br) return t.skip(reason);
  const p = await (await br.newContext({ viewport: { width: 1000, height: 800 } })).newPage();
  const errs: string[] = [];
  p.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(BASE + "/mail-compose.html", { waitUntil: "networkidle" });
  await p.waitForSelector("text=Noch kein Postfach verbunden");
  assert.ok(await p.locator("#again").isVisible());
  assert.deepEqual(errs, []);
  await p.context().close();
});

test("Handy-Ansicht: Kampagne ansehen, Kontakt und Termin eintragen, Chips nicht abgeschnitten", async (t) => {
  if (!br) return t.skip(reason);
  const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const p = await ctx.newPage();
  const errs: string[] = [];
  p.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(BASE + "/m/#kampagnen", { waitUntil: "networkidle" });
  // Hauptaktion im Daumenbereich
  const fab = p.locator("#fab");
  await fab.waitFor({ state: "visible" });
  assert.ok((await fab.boundingBox())!.y > 844 - 160, "Schwebender Knopf liegt unten");
  // Kampagne ansehen mit Ablauf und Verlauf
  await p.locator("#campaigns .m-camp", { hasText: "Testkampagne" }).locator("[data-open]").click();
  await p.waitForSelector("#kaBody .m-steps");
  assert.match(await p.locator("#kaBody").innerText(), /Einladung senden/);
  assert.match(await p.locator("#kaBody").innerText(), /Anna Weber/);
  await p.locator("#sheetCamp [data-close]").click();
  await p.waitForSelector("#sheetCamp", { state: "hidden" });
  // Kontakt hinzufügen
  await fab.click();
  await p.locator('#fmForm [name="first_name"]').fill("Lena");
  await p.locator('#fmForm [name="last_name"]').fill("Hartmann");
  await p.locator('#fmForm [name="email"]').fill("lena@hartmann.example");
  await p.locator('#fmForm [type="submit"]').click();
  await p.waitForSelector("#sheetForm", { state: "hidden" });
  assert.ok((await (await fetch(BASE + "/api/contacts")).json() as { email: string }[]).some((c) => c.email === "lena@hartmann.example"));
  // Neue Kontakte in die Kampagne: erst nach Rückfrage
  await p.locator("#campaigns .m-camp", { hasText: "Testkampagne" }).locator("[data-open]").click();
  await p.locator("#kaAdd").click();
  await p.locator("dialog button[value=yes]").click();
  await p.waitForFunction(() => /1 Kontakt hinzugefügt/.test(document.querySelector("#toast")?.textContent ?? ""));
  // Falsche LinkedIn-Adresse wird erklärt, nicht still verworfen
  await fab.click();
  await p.locator('#fmForm [name="linkedin_url"]').fill("https://www.linkedin.com/company/acme");
  await p.locator('#fmForm [type="submit"]').click();
  assert.match(await p.locator("#fmForm .m-form-err").innerText(), /Profil/);
  await p.locator("#sheetForm [data-close]").click();
  await p.waitForSelector("#sheetForm", { state: "hidden" });
  // Formular ohne Pflichtangabe zeigt eine Meldung statt zu speichern
  await fab.click();
  await p.locator('#fmForm [type="submit"]').click();
  assert.match(await p.locator("#fmForm .m-form-err").innerText(), /mindestens/);
  await p.locator("#sheetForm [data-close]").click();
  await p.waitForSelector("#sheetForm", { state: "hidden" });
  // Termin eintragen, ändern, löschen
  await p.locator("#tabMore").click();
  await p.locator('#menu [data-act="appts"]').click();
  await p.locator("#fab").click();
  await p.locator('#fmForm [name="title"]').fill("Kennenlernen Anna");
  await p.locator('#fmForm [type="submit"]').click();
  await p.waitForSelector("#appts .m-appt");
  assert.match(await p.locator("#appts").innerText(), /Kennenlernen Anna/);
  await p.locator("#appts [data-appt]").first().click();
  await p.locator('#fmForm [name="title"]').fill("Kennenlernen Anna Weber");
  await p.locator('#fmForm [type="submit"]').click();
  await p.waitForFunction(() => /Anna Weber/.test(document.querySelector("#appts")?.textContent ?? ""));
  await p.locator("#appts [data-appt]").first().click();
  await p.locator("#fmRemove").click();
  await p.locator("#fmRemove").click();
  await p.waitForSelector("#appts .m-appt", { state: "detached" });
  // Inbox: Quellen-Chips scrollen mit Hinweis am Rand, kein seitliches Scrollen der Seite
  await p.locator("#tabMessages").click();
  assert.ok(await p.locator("#convSources.scroll-fade").count() === 1);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1);
  assert.deepEqual(errs, []);
  await ctx.close();
});

for (const [name, w, h] of SIZES) {
  test(`Warteschlange, Kalender und Inbox: Hauptwege (${name})`, async (t) => {
    if (!br) return t.skip(reason);
    const ctx = await br.newContext({ viewport: { width: w, height: h } });
    await ctx.addInitScript("try{localStorage.setItem('ob-desktop','1')}catch(e){}");
    const p = await ctx.newPage();
    const errs: string[] = [];
    p.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
    p.on("pageerror", (e) => errs.push(e.message));
    // Warteschlange: geplante Aktionen der Testkampagne erscheinen
    await p.goto(BASE + "/queue.html", { waitUntil: "networkidle" });
    await p.waitForSelector("table.q tbody tr .q-type");
    assert.match(await p.locator("table.q").innerText(), /Profilbesuch/);
    // Kalender: Einstellungen sind eingeklappt, Termin anlegen, ansehen, löschen
    await p.goto(BASE + "/calendar.html", { waitUntil: "networkidle" });
    assert.equal(await p.locator("#myLink").isVisible(), false);
    await p.locator(".cal-set summary").click();
    assert.equal(await p.locator("#myLink").isVisible(), true);
    await p.locator("#btnNew").click();
    await p.locator("#fTitle").fill("Kennenlernen Mara");
    const soon = new Date(Date.now() + 86400000 + 3600000);
    await p.locator("#fStart").fill(`${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, "0")}-${String(soon.getDate()).padStart(2, "0")}T10:00`);
    await p.locator("#btnSave").click();
    await p.waitForFunction(() => !document.querySelector("dialog[open]"));
    const items = await (await fetch(BASE + "/api/calendar/upcoming")).json() as { items: { id: number; title: string }[] };
    const mine = items.items.find((a) => a.title === "Kennenlernen Mara");
    assert.ok(mine, "Termin ist gespeichert");
    await fetch(`${BASE}/api/calendar/${mine.id}`, { method: "DELETE", headers: { "x-outreach": "1", "content-type": "application/json" } });
    // Inbox: Seite baut den Rahmen mit drei Bereichen und den Leerzustand
    await p.goto(BASE + "/inbox.html", { waitUntil: "networkidle" });
    assert.ok(await p.locator(".inbox").isVisible());
    assert.ok(await p.locator("#list").count() > 0);
    assert.match(await p.locator(".kbd-hint").innerText(), /J.*K.*E/s);
    assert.deepEqual(errs, []);
    await ctx.close();
  });
}

for (const [name, w, h] of SIZES) {
  test(`Notizen am Kontakt: anlegen, bearbeiten, löschen, im Verlauf, in der Suche (${name})`, async (t) => {
    if (!br) return t.skip(reason);
    const ctx = await br.newContext({ viewport: { width: w, height: h }, hasTouch: name === "Handy" });
    const p = await ctx.newPage();
    const errs: string[] = [];
    p.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
    p.on("pageerror", (e) => errs.push(e.message));
    await p.goto(BASE + "/contacts.html", { waitUntil: "networkidle" });
    await p.locator("#rows tr[data-open]", { hasText: "Jonas Keller" }).click();
    await p.waitForSelector("#panel.open");
    await p.locator('#pTabs [data-p="notes"]').click();
    assert.match(await p.locator("#pNotes").innerText(), /Noch keine Notizen/);
    // Anlegen
    const nf = p.locator("#pNotes .ob-note-new textarea");
    await nf.fill(`Rückruf am Montag (${name})`);
    await p.locator("#pNotes .ob-note-new [type=submit]").click();
    await p.waitForSelector("#pNotes .ob-note");
    assert.match(await p.locator("#pNotes .ob-note").first().innerText(), /Rückruf am Montag/);
    assert.equal(await p.locator("#pNoteN").innerText(), "1");
    assert.equal(await nf.inputValue(), "", "Eingabefeld ist wieder leer");
    // Leere Notiz wird nicht gespeichert
    await p.locator("#pNotes .ob-note-new [type=submit]").click();
    assert.equal(await p.locator("#pNotes .ob-note").count(), 1);
    // Bearbeiten: eine halbfertige neue Notiz geht dabei nicht verloren
    await nf.fill("Halbfertig");
    await p.locator("#pNotes [data-edit]").first().click();
    await p.locator("#pNotes [data-cancel]").click();
    assert.equal(await nf.inputValue(), "Halbfertig");
    await nf.fill("");
    await p.locator("#pNotes [data-edit]").first().click();
    await p.locator("#pNotes .ob-note-edit textarea").fill("Rückruf am Dienstag");
    await p.locator("#pNotes .ob-note-edit [type=submit]").click();
    await p.waitForFunction(() => /Dienstag/.test(document.querySelector("#pNotes")?.textContent ?? ""));
    assert.match(await p.locator("#pNotes .ob-note-meta").first().innerText(), /bearbeitet/);
    // Auch im Verlauf des Kontakts
    await p.locator('#pTabs [data-p="hist"]').click();
    assert.match(await p.locator("#pHist").innerText(), /Notiz[\s\S]*Rückruf am Dienstag/);
    // Suche über Notizen in der Kontaktliste
    await p.locator("#pClose").click();
    await p.waitForSelector("#panel:not(.open)");
    await p.locator("#q").fill("dienstag");
    await p.waitForFunction(() => /Notiz: .*Dienstag/.test(document.querySelector("#rows")?.textContent ?? ""));
    assert.equal(await p.locator("#rows tr[data-open]").count(), 1);
    assert.match(await p.locator("#rows").innerText(), /Jonas Keller/);
    await p.locator("#q").fill("");
    // Löschen mit Rückfrage
    await p.locator("#rows tr[data-open]", { hasText: "Jonas Keller" }).click();
    await p.waitForSelector("#panel.open");
    await p.locator('#pTabs [data-p="notes"]').click();
    await p.locator("#pNotes [data-del]").first().click();
    await p.locator("dialog button[value=no]").click();
    assert.equal(await p.locator("#pNotes .ob-note").count(), 1, "Abbrechen behält die Notiz");
    await p.locator("#pNotes [data-del]").first().click();
    await p.locator("dialog button[value=yes]").click();
    await p.waitForSelector("#pNotes .ob-note", { state: "detached" });
    assert.match(await p.locator("#pNotes").innerText(), /Noch keine Notizen/);
    assert.equal(await p.locator("#pNoteN").isHidden(), true);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1, true);
    assert.deepEqual(errs, []);
    await ctx.close();
  });
}

test("Notizen in der Inbox (PC) und in der Unterhaltung am Handy", async (t) => {
  if (!br) return t.skip(reason);
  const H = { "content-type": "application/json", "x-outreach": "1" };
  await fetch(`${BASE}/api/contacts/1/notes`, { method: "POST", headers: H, body: JSON.stringify({ body: "Kennt Jonas von der Messe" }) });
  // PC: Kontaktkarte rechts
  const pc = await (await br.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errs: string[] = [];
  pc.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  pc.on("pageerror", (e) => errs.push(e.message));
  await pc.goto(BASE + "/inbox.html", { waitUntil: "networkidle" });
  await pc.locator("#list > *").first().click();
  await pc.locator('#cpTabs [data-t="notes"]').click();
  assert.match(await pc.locator("#cpNotes").innerText(), /Kennt Jonas von der Messe/);
  await pc.locator("#cpNotes .ob-note-new textarea").fill("Zweite Notiz aus der Inbox");
  await pc.locator("#cpNotes .ob-note-new textarea").press("Control+Enter");
  await pc.waitForFunction(() => document.querySelectorAll("#cpNotes .ob-note").length === 2);
  await pc.locator('#cpTabs [data-t="hist"]').click();
  await pc.waitForFunction(() => /Zweite Notiz aus der Inbox/.test(document.querySelector("#cpHist")?.textContent ?? ""));
  await pc.context().close();
  // Handy
  const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const p = await ctx.newPage();
  p.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(BASE + "/m/", { waitUntil: "networkidle" });
  await p.locator("[data-conv]").first().click();
  await p.waitForFunction(() => { const e = document.querySelector("#cvNoteCount") as HTMLElement | null; return !!e && !e.hidden; });
  assert.equal(await p.locator("#cvNoteCount").textContent(), "2");
  await p.locator("#cvMore").click();
  await p.locator('#cvMenu [data-a="notes"]').click();
  assert.match(await p.locator("#cvNotes").innerText(), /Kennt Jonas von der Messe/);
  await p.locator("#cvNotes .ob-note-new textarea").fill("Am Handy ergänzt");
  await p.locator("#cvNotes .ob-note-new [type=submit]").click();
  await p.waitForFunction(() => document.querySelectorAll("#cvNotes .ob-note").length === 3);
  assert.equal(await p.locator("#cvNoteCount").textContent(), "3");
  assert.ok((await (await fetch(`${BASE}/api/contacts/1/notes`)).json() as { notes: { body: string }[] }).notes.some((n) => n.body === "Am Handy ergänzt"));
  // Antwort schreiben bleibt erreichbar, kein seitliches Scrollen
  assert.ok(await p.locator("#cvText").isVisible());
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1);
  assert.deepEqual(errs, []);
  await ctx.close();
});

for (const [name, w, h] of SIZES) {
  test(`Vorlagen-Bibliothek im Kampagnen-Editor: speichern, einfügen, umbenennen, löschen (${name})`, async (t) => {
    if (!br) return t.skip(reason);
    const ctx = await br.newContext({ viewport: { width: w, height: h }, hasTouch: name === "Handy" });
    await ctx.addInitScript("try{localStorage.setItem('ob-desktop','1')}catch(e){}");
    const p = await ctx.newPage();
    const errs: string[] = [];
    p.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
    p.on("pageerror", (e) => errs.push(e.message));
    await p.goto(BASE + "/campaigns.html#neu-mail", { waitUntil: "networkidle" });
    await p.locator('#steps [data-open="0"]').click();
    const text = p.locator('#steps .stp-body textarea[data-k="text"]');
    await text.fill(`Hallo {{Vorname}}, kurze Frage zu {{Firma}} (${name})`);
    await p.locator('#steps .stp-body input[data-k="subject"]').fill("Frage an {{Firma}}");
    // Aktuellen Text als Vorlage speichern: Formular ist vorbefüllt
    await p.locator('#steps [data-lib="save"]').click();
    await p.waitForSelector("dialog.ob-lib #libName");
    assert.match(await p.locator("#libBody").inputValue(), /kurze Frage zu \{\{Firma\}\}/);
    assert.match(await p.locator("#libSubj").inputValue(), /Frage an/);
    await p.locator("#libName").fill("");
    await p.locator("dialog.ob-lib [data-save]").click();
    await p.waitForSelector(".ob-lib-err:not([hidden])");
    assert.match(await p.locator(".ob-lib-err").innerText(), /Namen/, "Name ist Pflicht, Meldung statt Absturz");
    await p.locator("#libName").fill(`Kurze Frage ${name}`);
    await p.locator("dialog.ob-lib [data-save]").click();
    await p.waitForSelector(`dialog.ob-lib .ob-lib-item:has-text("Kurze Frage ${name}")`);
    // doppelter Name wird erklärt
    await p.locator("dialog.ob-lib [data-new]").click();
    await p.locator("#libName").fill(`kurze frage ${name}`);
    await p.locator("#libBody").fill("Anderer Text");
    await p.locator("dialog.ob-lib [data-save]").click();
    await p.waitForSelector(".ob-lib-err:not([hidden])");
    assert.match(await p.locator(".ob-lib-err").innerText(), /schon/);
    await p.locator("dialog.ob-lib [data-back]").click();
    await p.waitForSelector("dialog.ob-lib .ob-lib-list");
    assert.equal(await p.locator("dialog.ob-lib .ob-lib-item").count(), 1, "Zurück führt in die Liste");
    // Enter im Namensfeld speichert wie ein Formular
    await p.locator("dialog.ob-lib [data-new]").click();
    await p.locator("#libName").fill(`Enter ${name}`);
    await p.locator("#libBody").fill("Per Enter gespeichert");
    await p.locator("#libName").press("Enter");
    await p.waitForSelector(`dialog.ob-lib .ob-lib-item:has-text("Enter ${name}")`);
    // Klick neben den Dialog im Formular verwirft nichts
    await p.locator("dialog.ob-lib [data-new]").click();
    await p.locator("#libName").fill("Ungespeichert");
    await p.mouse.click(2, 2);
    assert.equal(await p.locator("dialog.ob-lib #libName").inputValue(), "Ungespeichert");
    await p.locator("dialog.ob-lib [data-back]").click();
    // Umbenennen über das Stift-Symbol
    await p.locator("dialog.ob-lib").evaluate((d) => (d as HTMLDialogElement).close());
    await p.locator("#steps .stp-body textarea[data-k=text]").fill("");
    await p.locator('#steps [data-lib="insert"]').click();
    await p.locator("dialog.ob-lib .ob-lib-list li", { hasText: `Kurze Frage ${name}` }).locator("[data-edit]").click();
    await p.locator("#libName").fill(`Frage kurz ${name}`);
    await p.locator("dialog.ob-lib [data-save]").click();
    await p.waitForSelector(`dialog.ob-lib .ob-lib-item:has-text("Frage kurz ${name}")`);
    // Einfügen: Text und Betreff (Platzhalter bleiben stehen, die Vorschau füllt sie)
    await p.locator("#steps .stp-body input[data-k=subject]").fill("");
    await p.locator(`dialog.ob-lib .ob-lib-item:has-text("Frage kurz ${name}")`).click();
    await p.waitForSelector("dialog.ob-lib", { state: "detached" });
    assert.match(await text.inputValue(), /Hallo \{\{Vorname\}\}, kurze Frage/);
    assert.equal(await p.locator('#steps .stp-body input[data-k="subject"]').inputValue(), "Frage an {{Firma}}");
    assert.match(await p.locator("#preview").innerText(), /Hallo .*, kurze Frage zu/, "Vorschau zieht mit");
    // Löschen mit Rückfrage
    await p.locator('#steps [data-lib="insert"]').click();
    await p.waitForSelector("dialog.ob-lib .ob-lib-item");
    for (let n = await p.locator("dialog.ob-lib [data-edit]").count(); n > 0; n--) {
      await p.locator("dialog.ob-lib [data-edit]").first().click();
      await p.locator("dialog.ob-lib [data-del]").click();
      await p.locator("dialog:not(.ob-lib) button[value=yes]").click();
      await p.waitForSelector("dialog.ob-lib .ob-lib-item", { state: n > 1 ? "attached" : "detached" });
    }
    await p.waitForSelector("dialog.ob-lib .ob-lib-empty");
    assert.match(await p.locator("dialog.ob-lib").innerText(), /Noch keine Vorlagen/);
    // Das X schließt und entfernt den Dialog; erst danach ist er weg (vorher darauf zu lesen war ein Zufallstreffer)
    await p.locator("dialog.ob-lib [data-x]").click();
    await p.waitForSelector("dialog.ob-lib", { state: "detached" });
    // Absichtlich ausgelöste 400er (leerer Name, doppelter Name) sind keine Fehler der Seite
    assert.deepEqual(errs.filter((e) => !/status of 400/.test(e)), []);
    await ctx.close();
  });
}

test("Vorlage beim Antworten: Inbox am PC und Unterhaltung am Handy füllen die Platzhalter", async (t) => {
  if (!br) return t.skip(reason);
  const H = { "content-type": "application/json", "x-outreach": "1" };
  await fetch(`${BASE}/api/templates`, { method: "POST", headers: H, body: JSON.stringify({ name: "Danke", body: "Danke {{Vorname}}, ich melde mich bei {{Firma}}." }) });
  const errs: string[] = [];
  const pc = await (await br.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  pc.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  pc.on("pageerror", (e) => errs.push(e.message));
  await pc.goto(BASE + "/inbox.html", { waitUntil: "networkidle" });
  await pc.locator("#list > *").first().click();
  await pc.locator("#tplBtn").click();
  await pc.locator("dialog.ob-lib .ob-lib-item", { hasText: "Danke" }).click();
  await pc.waitForFunction(() => (document.querySelector("#text") as HTMLTextAreaElement | null)?.value.includes("Danke Anna, ich melde mich bei Nordlicht."));
  assert.equal(await pc.evaluate(() => document.activeElement?.id), "text", "Fokus liegt wieder im Antwortfeld");
  await pc.context().close();
  const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const p = await ctx.newPage();
  p.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(BASE + "/m/", { waitUntil: "networkidle" });
  await p.locator("[data-conv]").first().click();
  await p.locator("#cvTpl").click();
  await p.locator("dialog.ob-lib .ob-lib-item", { hasText: "Danke" }).click();
  await p.waitForFunction(() => (document.querySelector("#cvText") as HTMLTextAreaElement | null)?.value.includes("Danke Anna, ich melde mich bei Nordlicht."));
  assert.ok(await p.locator("#cvSend").isVisible());
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1);
  assert.deepEqual(errs, []);
  await ctx.close();
});

// Zeitversetzt senden: planen, ändern, abbrechen am PC; Handy plant über „Später“.
test("Später senden: planen, ändern und abbrechen (PC), planen (Handy)", async (t) => {
  if (!br) return t.skip(reason);
  const errs: string[] = [];
  const when = (days: number, h: number) => { const d = new Date(Date.now() + days * 86400_000); d.setHours(h, 0, 0, 0); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
  const pcCtx = await br.newContext({ viewport: { width: 1440, height: 900 } });
  await pcCtx.addInitScript("try{localStorage.setItem('ob-desktop','1')}catch(e){}");
  const pc = await pcCtx.newPage();
  pc.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  pc.on("pageerror", (e) => errs.push(e.message));
  await pc.goto(`${BASE}/inbox.html`, { waitUntil: "networkidle" });
  await pc.locator("#list [data-id]").first().click();
  await pc.waitForLoadState("networkidle");
  await pc.locator("#schedBtn").click();
  await pc.locator("dialog.ob-sched-dlg textarea").fill("Bis später!");
  await pc.locator("dialog.ob-sched-dlg input[type=datetime-local]").fill(when(3, 9));
  await pc.locator("dialog.ob-sched-dlg [data-ok]").click();
  await pc.locator("#schedHost .ob-sched-row").waitFor();
  assert.match(await pc.locator("#schedHost").innerText(), /Bis später!/);
  await pc.locator("#schedHost [data-edit]").click();
  await pc.locator("dialog.ob-sched-dlg textarea").fill("Neuer Text");
  await pc.locator("dialog.ob-sched-dlg [data-ok]").click();
  await pc.waitForFunction(() => document.querySelector("#schedHost")?.textContent?.includes("Neuer Text"));
  assert.equal(((await j("/api/inbox/scheduled", undefined, "GET")) as unknown[]).length, 1);
  await pc.locator("#schedHost [data-cancel]").click();
  await pc.locator("dialog button[value=yes]").click();
  await pc.waitForFunction(() => (document.querySelector("#schedHost") as HTMLElement | null)?.hidden === true);
  assert.equal(((await j("/api/inbox/scheduled", undefined, "GET")) as unknown[]).length, 0);
  assert.ok(await pc.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1);
  await pcCtx.close();

  const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errs.push(e.message));
  await p.goto(BASE + "/m/", { waitUntil: "networkidle" });
  await p.locator("[data-conv]").first().click();
  await p.locator("#cvLater").click();
  await p.locator("dialog.ob-sched-dlg textarea").fill("Handy-Nachricht");
  await p.locator("dialog.ob-sched-dlg input[type=datetime-local]").fill(when(3, 9));
  await p.locator("dialog.ob-sched-dlg [data-ok]").click();
  await p.locator("#cvSched .ob-sched-row").waitFor();
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1);
  const left = (await j("/api/inbox/scheduled", undefined, "GET")) as { id: number }[];
  assert.equal(left.length, 1);
  await j(`/api/inbox/scheduled/${left[0].id}/cancel`);
  assert.deepEqual(errs, []);
  await ctx.close();
});

// Befehlsleiste (Strg+K): findet Seiten und Aktionen, Enter öffnet, in Hell und Dunkel gleich lesbar.
test("Befehlsleiste: Suche, Enter öffnet die Seite, Aktion pausiert den Planer", async (t) => {
  if (!br) return t.skip(reason);
  for (const scheme of ["light", "dark"] as const) {
    await j("/api/pause"); // feste Ausgangslage, unabhängig von früheren Tests
    const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: scheme });
    await ctx.addInitScript("try{localStorage.setItem('ob-desktop','1')}catch(e){}");
    const p = await ctx.newPage();
    await p.goto(`${BASE}/contacts.html`, { waitUntil: "networkidle" });
    await p.waitForSelector(".ob-runner");
    await p.keyboard.press("Control+k");
    await p.keyboard.type("warte");
    await p.keyboard.press("Enter");
    await p.waitForURL(/queue\.html/);
    await p.waitForSelector(".ob-runner");
    await p.keyboard.press("Control+k");
    // Der Server startet pausiert: erst fortsetzen, dann wieder pausieren (Zustand bleibt für spätere Tests gleich).
    await p.keyboard.type("fortsetz");
    await p.keyboard.press("Enter");
    await p.waitForFunction(`!document.querySelector(".ob-runner")?.classList.contains("paused")`);
    await p.keyboard.press("Control+k");
    await p.keyboard.type("pausier");
    await p.keyboard.press("Enter");
    await p.waitForFunction(`document.querySelector(".ob-runner")?.classList.contains("paused")`);
    await ctx.close();
  }
});

// Ladefehler: kein endloses Skelett, sondern Meldung mit "Nochmal versuchen", das danach wirklich lädt.
test("Ladefehler zeigt Meldung mit Nochmal versuchen (Inbox, Kontakte)", async (t) => {
  if (!br) return t.skip(reason);
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript("try{localStorage.setItem('ob-desktop','1')}catch(e){}");
  const p = await ctx.newPage();
  for (const [page, api, box] of [["inbox.html", "**/api/inbox/conversations**", "#list"], ["contacts.html", "**/api/contacts", "#rows"]] as const) {
    const block = (r: { abort: () => Promise<void> }) => r.abort();
    await p.route(api, block);
    await p.goto(`${BASE}/${page}`);
    await p.waitForSelector(`${box} [role=alert]`);
    assert.equal(await p.locator(`${box} .skel`).count(), 0);
    await p.unroute(api, block);
    await p.locator(`${box} button`).click();
    await p.waitForSelector(`${box} [role=alert]`, { state: "detached" });
  }
  await ctx.close();
});

// Abnahmelauf (Schritt 45): Mit zwei Konten war die obere Leiste am Handy zu breit und schob Menü und „Kampagne starten“ aus dem Bild.
test("Handy: obere Leiste mit zwei Konten bleibt im Bild (Menüknopf erreichbar)", async (t) => {
  if (!br) return t.skip(reason);
  await j("/api/team/accounts", { name: "Zweitkonto" });
  for (const w of [360, 390, 412]) {
    const ctx = await br.newContext({ viewport: { width: w, height: 844 }, isMobile: true });
    const p = await ctx.newPage();
    await p.goto(`${BASE}/start.html`, { waitUntil: "networkidle" });
    await p.waitForSelector(".ob-account");
    const edges = await p.evaluate(() => [...document.querySelector(".ob-bar")!.children].filter((e) => e.getBoundingClientRect().width > 0).map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right), innerWidth]; }));
    for (const [l, r, iw] of edges) assert.ok(l >= 0 && r <= iw, `Leiste ragt bei ${w}px aus dem Bild: ${JSON.stringify(edges)}`);
    await ctx.close();
  }
});
