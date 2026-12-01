import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { existsSync } from "node:fs";
import { submitTypedMessage } from "./linkedin.ts";

type Br = Awaited<ReturnType<typeof chromium.launch>>;
async function launch(t: test.TestContext): Promise<Br | null> {
  const exe = ["/opt/pw-browsers/chromium"].find((x) => existsSync(x));
  try { return await chromium.launch(exe ? { executablePath: exe } : {}); }
  catch { t.skip("Kein Browser installiert (z. B. in der Prüfung auf GitHub)"); return null; }
}

// Absenden-Verhalten wie bei LinkedIn: Enter sendet (leert das Feld), Umschalt+Enter macht einen Zeilenumbruch
const FIELD = `<div role=textbox contenteditable=true id=box style="width:200px;height:60px;border:1px solid"></div><div id=log></div>
  <script>box.addEventListener('keydown',e=>{ if(e.key==='Enter'&&!e.shiftKey&&window.__enterSends!==false){e.preventDefault();log.textContent+=box.innerText+'|';box.innerText='';} })</script>`;

test("ohne Senden-Knopf (Eingabetaste sendet) wird Enter gedrückt", async (t) => {
  const br = await launch(t); if (!br) return;
  try {
    const p = await br.newPage();
    await p.setContent(`<form class=msg-form><button type=button aria-label="Sendeoptionen öffnen" class="msg-form__send-toggle"></button>${FIELD}</form>`);
    const form = p.locator("form.msg-form"), box = p.locator("#box");
    await box.click();
    await p.keyboard.type("Hallo");
    await p.keyboard.press("Shift+Enter");
    await p.keyboard.type("Welt");
    assert.equal(await p.locator("#log").textContent(), "", "Umschalt+Enter darf nicht senden");
    assert.equal(await submitTypedMessage(form, box), null);
    assert.equal(await p.locator("#log").textContent(), "Hallo\nWelt|");
  } finally { await br.close(); }
});

test("mit Senden-Knopf wird der Knopf geklickt, nicht Enter", async (t) => {
  const br = await launch(t); if (!br) return;
  try {
    const p = await br.newPage();
    await p.setContent(`<form class=msg-form>${FIELD}<button type=button class="msg-form__send-button" onclick="log.textContent+='klick:'+box.innerText+'|';box.innerText=''">Senden</button></form>
      <script>window.__enterSends=false</script>`);
    await p.locator("#box").click();
    await p.keyboard.type("Hi");
    assert.equal(await submitTypedMessage(p.locator("form.msg-form"), p.locator("#box")), null);
    assert.equal(await p.locator("#log").textContent(), "klick:Hi|");
  } finally { await br.close(); }
});

test("bleibt das Feld gefüllt, gibt es einen klaren Fehler", async (t) => {
  const br = await launch(t); if (!br) return;
  try {
    const p = await br.newPage();
    await p.setContent(`<form class=msg-form><div role=textbox contenteditable=true id=box></div></form>`);
    await p.locator("#box").click();
    await p.keyboard.type("Hi");
    const r = await submitTypedMessage(p.locator("form.msg-form"), p.locator("#box"));
    assert.equal(r?.kind, "fail");
  } finally { await br.close(); }
});

test("direkte Antwort: schnelle Bestätigung ohne Wartezeiten", async (t) => {
  const br = await launch(t); if (!br) return;
  try {
    const p = await br.newPage();
    await p.setContent(`<form class=msg-form>${FIELD}</form>`);
    const box = p.locator("#box");
    await box.click();
    await p.keyboard.insertText("Hallo");
    const t0 = Date.now();
    assert.equal(await submitTypedMessage(p.locator("form.msg-form"), box, true), null);
    assert.ok(Date.now() - t0 < 400, "Bestätigung darf nicht 400 bis 600 ms Pause abwarten");
    assert.equal(await p.locator("#log").textContent(), "Hallo|");
  } finally { await br.close(); }
});
