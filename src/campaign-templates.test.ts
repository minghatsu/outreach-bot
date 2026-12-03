/** Fertige Kampagnenvorlagen (public/ui/presets.js): gültig, startklar und ohne leere Platzhaltertexte. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { validateSteps } from "./sequences.ts";
import { render } from "./templates.ts";
import type { Contact, Step } from "./types.ts";

interface Preset { name: string; group: string; desc: string; who?: string; steps: Step[] }
const ctx: { OB_PRESETS?: Record<string, Preset>; OB_PRESET_DAYS?: (s: Step[]) => number } = {};
vm.runInNewContext(readFileSync("public/ui/presets.js", "utf8"), ctx);
const PRESETS = ctx.OB_PRESETS!;
const READY = Object.entries(PRESETS).filter(([, p]) => p.group === "ready");

const full = { first_name: "Julia", last_name: "Beispiel", company: "Muster GmbH", position: "Geschäftsführerin" } as Contact;
const bare = { first_name: "", last_name: "", company: "", position: "" } as Contact;
/** Längste Fassung einer Variante {a|b}, um Längengrenzen sicher zu prüfen. */
const longest = (t: string) => render(t.replace(/\{([^{}]*\|[^{}]*)\}/g, (_, o: string) => o.split("|").reduce((a, b) => (b.length > a.length ? b : a))), full);
const texts = (p: Preset) => p.steps.flatMap((s) => s.type === "invite" ? [s.note ?? "", s.noteB ?? ""] : s.type === "message" ? [s.text, s.textB ?? ""] : s.type === "email" ? [s.subject, s.text] : []);

test("mindestens fünf startklare Vorlagen, alle gültig", () => {
  assert.ok(READY.length >= 5);
  for (const [k, p] of Object.entries(PRESETS)) {
    if (k === "empty") continue;
    assert.doesNotThrow(() => validateSteps(structuredClone(p.steps)), `Vorlage ${k} ungültig`);
  }
});

test("startklare Vorlagen: keine Platzhaltertexte, Notizen kurz, vollständig ausgefüllt", () => {
  for (const [k, p] of READY) {
    assert.ok(p.who && p.desc && p.name, `${k}: Beschreibung fehlt`);
    for (const t of texts(p)) {
      assert.ok(!/\.\.\.|…|\[.*\]/.test(t), `${k}: Platzhaltertext in „${t.slice(0, 40)}“`);
    }
    for (const s of p.steps) {
      if (s.type === "invite") { assert.ok(s.note?.trim(), `${k}: Einladung ohne Text`); assert.ok(longest(s.note!).length <= 200, `${k}: Notiz über 200 Zeichen`); }
      if (s.type === "message") assert.ok(s.text.trim(), `${k}: leere Nachricht`);
      if (s.type === "email") assert.ok(s.subject.trim() && s.text.trim(), `${k}: leere E-Mail`);
    }
  }
});

test("Texte brauchen nur Vor- und Nachname, nichts bleibt unersetzt", () => {
  const named = { ...bare, first_name: "Julia", last_name: "Beispiel" } as Contact;
  for (const [k, p] of READY) {
    for (const t of texts(p)) {
      assert.ok(!/\{\{\s*(firma|position)\s*\}\}/i.test(t), `${k}: Firma/Position im Text`);
      const out = render(t, named);
      assert.ok(!/[{}]/.test(out) && !/ {2,}| ,/.test(out), `${k}: Lücke oder Rest in „${out.slice(0, 50)}“`);
    }
  }
});

test("Nachrichten gehen nur an Vernetzte: vorher Annahme abwarten oder Bedingung", () => {
  for (const [k, p] of READY) {
    p.steps.forEach((s, i) => {
      if (s.type !== "message") return;
      const before = p.steps.slice(0, i);
      assert.ok(before.some((x) => x.type === "wait_accept" || (x.type === "if" && x.cond === "accepted")), `${k}: Schritt ${i + 1} erreicht Nicht-Vernetzte`);
    });
  }
});

test("keine Versprechen und kein Werbesprech", () => {
  const banned = /kostenlos|garantiert|gratis|einmalig|revolution|bahnbrechend|jetzt zugreifen|nur noch heute|100\s?%/i;
  for (const [k, p] of READY) for (const t of texts(p)) assert.ok(!banned.test(t), `${k}: verbotenes Wort in „${t.slice(0, 40)}“`);
});

test("Wartezeiten: Dauer der Vorlage wird richtig berechnet", () => {
  assert.equal(ctx.OB_PRESET_DAYS!([{ type: "wait", days: 2 }, { type: "wait_accept", maxDays: 7 }, { type: "end" }, { type: "wait", days: 50 }]), 9);
  assert.equal(ctx.OB_PRESET_DAYS!(PRESETS.kalt.steps), 1 + 14 + 4);
  assert.equal(ctx.OB_PRESET_DAYS!([]), 0);
});

test("Schnellstart-Menü und Editor kennen dieselben Vorlagen", () => {
  const shell = readFileSync("public/ui/shell.js", "utf8");
  const keys = [...shell.slice(shell.indexOf("const QUICK = [")).split("];")[0].matchAll(/\["(\w+)", "/g)].map((m) => m[1]);
  assert.ok(keys.length >= 5);
  for (const k of keys) assert.ok(PRESETS[k], `Menü verweist auf unbekannte Vorlage ${k}`);
});

test("Kaltkontakt und Veranstaltung schicken keine unaufgeforderte E-Mail", () => {
  for (const k of ["kalt", "event"]) assert.ok(!PRESETS[k].steps.some((s) => s.type === "email"), `${k}: E-Mail an Unbekannte`);
});

test("Wiederaktivierung erreicht auch früher Angeschriebene", () => {
  const msgs = PRESETS.reaktiv.steps.filter((s) => s.type === "message");
  assert.ok(msgs.length >= 2 && msgs.every((s) => s.type === "message" && s.again === true));
});

test("Bausteine mit E-Mail nach LinkedIn zeigen den Rechtshinweis", () => {
  for (const k of ["multi", "cond"]) assert.match((PRESETS[k] as Preset & { note?: string }).note ?? "", /Einwilligung/, `${k}: Hinweis fehlt`);
});
