// Browser-Test der Oberfläche auf PC- und Handy-Größe: keine Konsolenfehler, kein seitliches Scrollen, Hauptwege laufen.
// Startet den echten Server mit leerer temporärer Datenbank (Planer pausiert, keine Aktion nach außen).
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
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
});
after(() => {
  server?.kill();
  void br?.close();
  rmSync(dir, { recursive: true, force: true });
});

const PAGES = ["", "contacts.html", "campaigns.html", "campaigns.html#k1", "campaigns.html#neu", "queue.html", "settings.html", "team.html", "finder.html", "ai.html", "integrations.html", "email.html", "mail.html", "inbox.html", "reports.html", "calendar.html", "login.html", "offline.html", "m/"];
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
  await p.locator("#tabAppts").click();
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
    assert.deepEqual(errs, []);
    await ctx.close();
  });
}
