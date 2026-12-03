// Kontrast der Farben in public/ui/app.css (Text mindestens 4,5:1), hell und dunkel.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../public/ui/app.css", import.meta.url), "utf8");
const vars = (block: string) => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)].map((m) => [m[1], m[2]]));
const light = vars(css.match(/:root\s*\{([^}]*)\}/)![1]);
const darkAuto = vars(css.match(/:root:not\(\[data-theme="light"\]\)\s*\{([^}]*)\}/)![1]);
const dark = vars(css.match(/:root\[data-theme="dark"\]\s*\{([^}]*)\}/)![1]);

const lum = (h: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// Textfarbe auf Hintergrund
const PAARE: [string, string][] = [
  ["text", "bg"], ["text", "surface"], ["text", "surface-2"], ["muted", "bg"], ["muted", "surface"], ["muted", "surface-2"],
  ["accent", "bg"], ["accent", "surface"], ["accent", "accent-soft"], ["accent-text", "accent"],
  ["ok", "ok-soft"], ["warn", "warn-soft"], ["err", "err-soft"], ["info", "info-soft"],
  ["ok", "surface"], ["warn", "surface"], ["err", "surface"],
  ["side-text", "side"], ["side-muted", "side"], ["side-text", "side-on"],
];
for (const [name, t] of [["hell", light], ["dunkel", dark]] as const) {
  test(`Kontrast ${name}: Text und Statusfarben mindestens 4,5:1`, () => {
    for (const [fg, bg] of PAARE) {
      assert.ok(t[fg] && t[bg], `Variable fehlt: ${fg} oder ${bg}`);
      assert.ok(ratio(t[fg], t[bg]) >= 4.5, `${fg} (${t[fg]}) auf ${bg} (${t[bg]}): ${ratio(t[fg], t[bg]).toFixed(2)}:1`);
    }
  });
}
test("Dunkel: Automatik und fester Dunkelmodus haben dieselben Farben", () => assert.deepEqual(darkAuto, dark));

// Bekannte Lücke: Zahlen-Abzeichen, „Löschen“-Knopf und Fehler-Meldungen setzen weißen Text auf --err.
test("Weißer Text auf --err mindestens 4,5:1 (hell und dunkel)", { todo: "dunkel: Weiß auf #e8897f hat nur 2,5:1" }, () => {
  assert.ok(ratio("#ffffff", light.err) >= 4.5, "hell");
  assert.ok(ratio("#ffffff", dark.err) >= 4.5, "dunkel");
});
