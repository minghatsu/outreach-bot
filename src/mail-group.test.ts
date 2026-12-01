// Mailliste nach Jahr und Monat gruppiert, auf- und zuklappbar (public/mail/group.js)
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { chromium } from "playwright";

// @ts-expect-error Browser-Skript ohne Typdeklaration; es setzt nur globalThis.MBGroup
await import("../public/mail/group.js");
type M = { uid: number; date: string | null; seen: boolean };
const G = (globalThis as unknown as { MBGroup: Record<string, (...a: any[]) => any> }).MBGroup;
const d = (y: number, mo: number, day: number, h = 12) => new Date(y, mo - 1, day, h).toISOString();
const mails: M[] = [
  { uid: 1, date: d(2025, 12, 31, 23), seen: true },
  { uid: 2, date: d(2026, 1, 1, 0), seen: false },
  { uid: 3, date: d(2026, 12, 1), seen: false },
  { uid: 4, date: d(2026, 12, 20), seen: true },
  { uid: 5, date: null, seen: true },
  { uid: 6, date: d(2026, 1, 31, 23), seen: true },
];

test("Mails werden neueste zuerst nach Monat gruppiert, Jahreswechsel getrennt", () => {
  const g = G.groupByMonth(mails);
  assert.deepEqual(g.map((x: any) => x.label), ["Dezember 2026", "Januar 2026", "Dezember 2025", "Ohne Datum"]);
  assert.deepEqual(g[0].items.map((m: M) => m.uid), [4, 3]);
  assert.deepEqual(g[1].items.map((m: M) => m.uid), [6, 2]);
});

test("Jahr, Monat und ungelesene Zähler", () => {
  const y = G.groupByYear(mails);
  assert.deepEqual(y.map((x: any) => [x.label, x.count, x.unread]), [["2026", 4, 2], ["2025", 1, 0], ["Ohne Datum", 1, 0]]);
  assert.deepEqual(y[0].months.map((m: any) => [m.label, m.unread]), [["Dezember 2026", 1], ["Januar 2026", 1]]);
});

test("Standard: nur aktueller Monat und Jahr offen", () => {
  const now = new Date(2026, 11, 15);
  assert.equal(G.defaultOpen("m", "2026-12", now), true);
  assert.equal(G.defaultOpen("m", "2026-11", now), false);
  assert.equal(G.defaultOpen("y", "2026", now), true);
  assert.equal(G.defaultOpen("y", "2025", now), false);
});

test("Überschriften klappen per Knopf auf und zu (aria-expanded) und melden den Zustand", async (t) => {
  const exe = ["/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell", "/opt/pw-browsers/chromium"].find((x) => existsSync(x));
  let br;
  try { br = await chromium.launch(exe ? { executablePath: exe } : {}); } catch { t.skip("Kein Browser installiert"); return; }
  try {
    const p = await br.newPage();
    await p.setContent("<style>.mb-gb{display:grid;grid-template-rows:0fr;visibility:hidden}.mb-g.open>.mb-gb{grid-template-rows:1fr;visibility:visible}.mb-gi{overflow:hidden;min-height:0}</style><div id=r></div>");
    await p.evaluate("window.__name = (f) => f"); // tsx fügt diese Hilfsfunktion ein
    await p.addScriptTag({ content: readFileSync("public/mail/group.js", "utf8") });
    const log = await p.evaluate((items) => {
      const w = window as any, r = document.getElementById("r")!, calls: string[] = [];
      r.innerHTML = w.MBGroup.render(items, { isOpen: (k: string, key: string) => w.MBGroup.defaultOpen(k, key, new Date(2026, 11, 15)), renderMonth: (it: any[]) => it.map((m) => `<div class=mb-row>${m.uid}</div>`).join("") });
      w.MBGroup.bind(r, (k: string, key: string, open: boolean) => calls.push(`${k}:${key}:${open}`));
      const hd = (key: string) => r.querySelector(`.mb-gh[data-key="${key}"]`) as HTMLButtonElement;
      const out: any = { before: [hd("2026-12").ariaExpanded, hd("2026-01").ariaExpanded, hd("2025").ariaExpanded] };
      hd("2026-01").click(); hd("2025").click();
      out.after = [hd("2026-01").ariaExpanded, hd("2025").ariaExpanded];
      hd("2026-12").click();
      out.closed = hd("2026-12").getAttribute("aria-expanded");
      out.calls = calls;
      return out;
    }, mails);
    assert.deepEqual(log.before, ["true", "false", "false"]);
    assert.deepEqual(log.after, ["true", "true"]);
    assert.equal(log.closed, "false");
    assert.deepEqual(log.calls, ["m:2026-01:true", "y:2025:true", "m:2026-12:false"]);
    // Geschlossene Gruppen sind für Tastatur und Screenreader unsichtbar
    assert.equal(await p.locator("#mbg-m-2026-12 .mb-row").first().isHidden(), true);
    assert.equal(await p.locator("#mbg-m-2026-01 .mb-row").first().isVisible(), true);
  } finally { await br.close(); }
});
