// Bewegung (Schritt 50): Alle Animationen respektieren „Bewegung reduzieren“, bleiben kurz und ruckeln nicht.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const files: string[] = [];
const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== "fonts") walk(p); } else if (/\.(css|html|js)$/.test(e.name) && e.name !== "sw.js") files.push(p); } };
walk("public");
const src = new Map(files.map((f) => [f, readFileSync(f, "utf8")]));

// Inhalt aller „prefers-reduced-motion: reduce“-Blöcke (mit Klammerzählung)
function reduceBlocks(text: string): string {
  let out = "", i = 0;
  while ((i = text.indexOf("prefers-reduced-motion: reduce", i)) >= 0) {
    const open = text.indexOf("{", i); if (open < 0) break;
    let depth = 1, j = open + 1;
    while (j < text.length && depth) { if (text[j] === "{") depth++; else if (text[j] === "}") depth--; j++; }
    out += text.slice(open + 1, j - 1) + "\n"; i = j;
  }
  return out;
}
function stripBlocks(text: string): string {
  let out = "", i = 0;
  for (;;) {
    const k = text.indexOf("@media (prefers-reduced-motion: reduce)", i);
    if (k < 0) { out += text.slice(i); break; }
    out += text.slice(i, k);
    const open = text.indexOf("{", k); let depth = 1, j = open + 1;
    while (j < text.length && depth) { if (text[j] === "{") depth++; else if (text[j] === "}") depth--; j++; }
    i = j;
  }
  return out;
}
const appReduce = reduceBlocks(src.get("public/ui/app.css")!);

test("jede Animation hat einen Ersatz für „Bewegung reduzieren“", () => {
  const missing: string[] = [];
  for (const [f, text] of src) {
    if (!/\.(css|html)$/.test(f)) continue;
    const mine = reduceBlocks(text) + appReduce;
    for (const m of stripBlocks(text).matchAll(/([^{}@;]+)\{[^{}]*?\banimation(?:-name)?\s*:\s*(?!none)[^;}]+/g)) {
      const sel = m[1].trim().split(",").pop()!.trim();
      if (!sel || /^(from|to|\d+%)/.test(sel)) continue;
      const cls = /^dialog/.test(sel) ? sel : (sel.match(/[.#][\w-]+/g) ?? []).pop();
      if (cls === ".undo-bar") continue; // Rückgängig-Balken: zeigt die Restzeit an, ist Information und keine Zierde
      if (!cls || !mine.includes(cls)) missing.push(`${f}: ${sel}`);
    }
  }
  assert.deepEqual(missing, [], "Animationen ohne Ersatz bei reduzierter Bewegung");
});

test("sanftes Scrollen nur ohne reduzierte Bewegung", () => {
  const bad: string[] = [];
  for (const [f, text] of src) text.split("\n").forEach((l, i) => { if (/behavior:\s*["']smooth["']/.test(l) && !/reduce|reduced\(\)/.test(l)) bad.push(`${f}:${i + 1}`); });
  assert.deepEqual(bad, []);
});

test("die allgemeine Bremse für Übergänge ist vorhanden", () => {
  assert.match(appReduce, /transition-duration:\s*\.01ms\s*!important/);
  assert.match(appReduce, /scroll-behavior:\s*auto\s*!important/);
});

test("keine „transition: all“ (es soll nur das sich bewegen, was gemeint ist)", () => {
  const bad: string[] = [];
  for (const [f, text] of src) text.split("\n").forEach((l, i) => { if (/transition:\s*all\b/.test(l)) bad.push(`${f}:${i + 1}`); });
  assert.deepEqual(bad, []);
});

test("Animationen sind kurz (höchstens 0,4 s), außer Dauerschleifen und der Rückgängig-Balken", () => {
  const long: string[] = [];
  for (const [f, text] of src) {
    if (!/\.(css|html)$/.test(f)) continue;
    for (const m of stripBlocks(text).matchAll(/(?:animation|transition)\s*:\s*([^;}]+)/g)) {
      const v = m[1];
      if (/infinite/.test(v) || /mb-drain/.test(v)) continue;
      for (const t of v.matchAll(/(?<![\w.-])(\d*\.?\d+)(ms|s)\b/g)) {
        const sec = t[2] === "ms" ? +t[1] / 1000 : +t[1];
        // zweiter Zeitwert eines Übergangs ist die Verzögerung, nicht die Dauer
        if (sec > 0.4) long.push(`${f}: ${v.trim().slice(0, 80)}`);
      }
    }
  }
  assert.deepEqual([...new Set(long)], []);
});

test("Tippen: Schaltflächen entfernen die Doppeltipp-Verzögerung am Handy", () => {
  assert.match(src.get("public/ui/app.css")!, /touch-action:\s*manipulation/);
});
