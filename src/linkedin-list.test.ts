import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { existsSync } from "node:fs";
import { readListByClicking } from "./linkedin.ts";

// Nachrichtenliste ohne Links (Zeilen nur anklickbar, Adresse wechselt per Klick), wie bei LinkedIn
test("Unterhaltungen ohne Link werden per Klick erkannt", async (t) => {
  const exe = ["/opt/pw-browsers/chromium"].find((x) => existsSync(x));
  let br;
  try { br = await chromium.launch(exe ? { executablePath: exe } : {}); }
  catch { t.skip("Kein Browser installiert (z. B. in der Prüfung auf GitHub)"); return; }
  try {
    const p = await br.newPage();
    await p.addInitScript("window.__name = (f) => f"); // tsx fügt diese Hilfsfunktion ein, das gebaute Programm nicht
    await p.route("https://www.linkedin.com/**", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: `<meta charset="utf-8"><main><section style="width:300px"><div>
          <div class=r><span>Status: online</span><h3>Dominik Schmid</h3><time>12:09</time><time style="position:absolute;width:1px;height:1px;overflow:hidden">12:09</time><p>Sie: Hi Dominik</p></div>
          <div class=r><h3>Simon Rüger</h3><time>Gestern</time><p>Sie: Hi Simon</p></div></div></section>
          <section style="margin-left:600px"><span>12:10</span></section></main>
          <script>document.querySelectorAll('.r').forEach((e,i)=>e.onclick=()=>history.pushState({},'','/messaging/thread/2-id'+i+'==/'))</script>`,
      }),
    );
    await p.goto("https://www.linkedin.com/messaging/");
    const rows = await readListByClicking(p, 10);
    assert.deepEqual(rows.map((r) => [r.threadId, r.name, r.timeLabel]), [
      ["2-id0==", "Dominik Schmid", "12:09"],
      ["2-id1==", "Simon Rüger", "Gestern"],
    ]);
    assert.match(rows[0].preview, /Hi Dominik/);
  } finally {
    await br.close();
  }
});

test("bekannte Unterhaltungen werden nicht angeklickt", async (t) => {
  const exe = ["/opt/pw-browsers/chromium"].find((x) => existsSync(x));
  let br: Awaited<ReturnType<typeof chromium.launch>>;
  try { br = await chromium.launch(exe ? { executablePath: exe } : {}); }
  catch { t.skip("Kein Browser installiert (z. B. in der Prüfung auf GitHub)"); return; }
  try {
    const p = await br.newPage();
    await p.addInitScript("window.__name = (f) => f");
    await p.route("https://www.linkedin.com/**", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: `<meta charset="utf-8"><main><section style="width:300px">
          <div class=r><h3>Dominik Schmid</h3><time>12:09</time><p>Hi</p></div>
          <div class=r><h3>Simon Rüger</h3><time>Gestern</time><p>Hallo</p></div></section></main>
          <script>document.querySelectorAll('.r').forEach((e,i)=>e.onclick=()=>history.pushState({},'','/messaging/thread/2-neu'+i+'==/'))</script>`,
      }),
    );
    await p.goto("https://www.linkedin.com/messaging/");
    const rows = await readListByClicking(p, 10, new Map([["dominik schmid", "2-bekannt=="]]));
    assert.deepEqual(rows.map((r) => r.threadId), ["2-bekannt==", "2-neu1=="], "Dominik ohne Klick, Simon per Klick");
  } finally {
    await br.close();
  }
});
