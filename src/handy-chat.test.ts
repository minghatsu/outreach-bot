// Handy-Chat (Unterhaltungsblatt): ⋯-Menü, Infofeld, Knopfreihe und eingeklappter Mail-Fußtext passen auf 360 und 390 px, nichts verdeckt die Nachricht.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium, type Browser } from "playwright";
const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const dir = mkdtempSync(path.join(tmpdir(), "zz-chat-"));
let server: ChildProcess, br: Browser;
before(async () => {
  const exe = ["/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell", "/opt/pw-browsers/chromium"].find((x) => existsSync(x));
  br = await chromium.launch(exe ? { executablePath: exe } : {});
  server = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], { env: { ...process.env, DATA_DIR: dir, PORT: String(PORT), MAIL_USER: "", MAIL_PASSWORD: "" }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE + "/api/status")).ok) break; } catch {} await new Promise((r) => setTimeout(r, 150)); }
  await fetch(BASE + "/api/pause", { method: "POST", headers: { "x-outreach": "1" } });
  await fetch(BASE + "/api/contacts/import", { method: "POST", headers: { "content-type": "text/csv", "x-outreach": "1" }, body: "first_name,last_name,company,position,linkedin_url,email\nAnna,Weber,Nordlicht,Chefin,https://www.linkedin.com/in/anna-weber,anna@nordlicht.de\nJonas,Keller,Keller GmbH,Inhaber,https://www.linkedin.com/in/jonas-keller,jonas@keller.de\n" });
  const raw = new DatabaseSync(path.join(dir, "outreach.db")); raw.exec("PRAGMA busy_timeout = 5000");
  raw.prepare("INSERT INTO inbox_conversations (channel, thread_key, contact_id, counterpart_name, counterpart_address, subject, account, last_at, last_snippet, last_direction, unread) VALUES ('email','m:1',2,'Jonas Keller Geschäftsführer der Keller Maschinenbau und Anlagen GmbH','jonas@keller.de','Angebot','kontakt@miracleframe.de',datetime('now'),'Hallo','in',1)").run();
  const body = "Hallo Sascha,\n\nvielen Dank für Ihre Nachricht. Wir melden uns bis Freitag mit dem Angebot.\n\nViele Grüße\nJonas\n\n----------------------------------------\nKeller Maschinenbau GmbH, Musterstr. 1, 12345 Musterstadt, Geschäftsführer: Jonas Keller, HRB 12345, Amtsgericht Musterstadt\nDiese E-Mail enthält vertrauliche Informationen.";
  raw.prepare("INSERT INTO inbox_messages (conversation_id, external_id, direction, sender_name, body, at) VALUES (1,'mm1','in','Jonas Keller',?,datetime('now'))").run(body);
  raw.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('mailAccounts', ?)").run(JSON.stringify([{ user: 'kontakt@miracleframe.de', pass: 'x', provider: 'ionos', dailyLimit: 10, smtpHost: 's.test', imapHost: 'imap.ionos.de' }]));
  raw.close();
});
after(() => { server?.kill(); void br?.close(); rmSync(dir, { recursive: true, force: true }); });
for (const w of [360, 390]) test("Chat " + w, async () => {
  const ctx = await br.newContext({ viewport: { width: w, height: 740 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  const p = await ctx.newPage(); const errs: string[] = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  await p.goto(BASE + "/m/", { waitUntil: "networkidle" });
  await p.locator('#convSources [data-f^="box:"]').first().click(); await p.locator("[data-conv]").first().click(); await p.waitForTimeout(600);
  const box = async (s: string) => (await p.locator(s).boundingBox());
  const head = await box(".m-cvhead"), more = await box("#cvMore"), done = await box("#sheetConv [data-close]"), name = await box("#cvName"), msgs = await box("#cvMsgs"), form = await box("#cvForm");
  assert.ok(more!.x + more!.width <= w && done!.x + done!.width <= w, "Knöpfe im Bild");
  assert.ok(more!.x + more!.width <= done!.x + 1, "⋯ und Fertig überlappen nicht");
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "kein seitliches Scrollen");
  // Fußtext eingeklappt
  assert.ok(!(await p.locator(".m-rest").isVisible()), "Fußtext eingeklappt");
  const txt = await p.locator("#cvMsgs").innerText();
  assert.ok(/Mehr anzeigen/.test(txt));
  // Knopfreihe
  const row = await p.evaluate(() => { const r = document.querySelector(".m-airow")!; const b = [...r.children].map((c) => { const x = c.getBoundingClientRect(); return [c.textContent, Math.round(x.left), Math.round(x.right), Math.round(x.height)]; }); return { sw: r.scrollWidth, cw: (r as HTMLElement).clientWidth, b }; });
  assert.ok(row.sw <= row.cw + 1, "Knopfreihe passt");
  // Menü
  await p.locator("#cvMore").click(); await p.waitForTimeout(300);
  const labels = await p.locator("#cvMenu button").allInnerTexts();
  assert.deepEqual(labels.map((l) => l.replace(/\d+$/, "").trim()), ["Kontakt ansehen", "Notizen", "Nicht mehr kontaktieren", "E-Mail löschen"]);
  const m = await box("#cvMenu"); assert.ok(m!.x >= 0 && m!.x + m!.width <= w && m!.y + m!.height <= 740, "Menü im Bild");
  // Menü per Tippen daneben schließen
  await p.locator("#cvMsgs").click({ position: { x: 5, y: 5 } }); assert.ok(await p.locator("#cvMenu").isHidden(), "Menü schließt");
  // Infofeld
  await p.locator("#cvMore").click(); await p.locator('#cvMenu [data-a="info"]').click(); await p.waitForTimeout(200);
  const msgs2 = await box("#cvMsgs"), form2 = await box("#cvForm");
  assert.ok(msgs2!.height >= 100, "Nachricht bleibt sichtbar, Höhe " + msgs2!.height);
  assert.ok(form2!.y + form2!.height <= 740, "Eingabe im Bild");
  await p.locator("#cvInfoX").click(); assert.ok(await p.locator("#cvInfo").isHidden());
  // Notizen
  await p.locator("#cvMore").click(); await p.locator('#cvMenu [data-a="notes"]').click(); await p.waitForTimeout(400);
  const msgs3 = await box("#cvMsgs"); assert.ok(msgs3!.height >= 100, "mit Notizen Höhe " + msgs3!.height);
  // Mehr anzeigen
  await p.locator("#cvInfoX").click(); await p.locator(".m-more").click(); assert.ok(await p.locator(".m-rest").isVisible()); assert.match(await p.locator(".m-rest").innerText(), /Amtsgericht/);
  // Postfach-Name
  assert.deepEqual(errs, []);
});
