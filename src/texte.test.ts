import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { klartext, VERBOTENE_WOERTER, ALLGEMEIN, NETZ_FEHLER } from "./texte.ts";

test("Rohe Fehler aus Netz, Datenbank, Dateien und Diensten werden zu Klartext", () => {
  assert.equal(klartext(Object.assign(new Error("getaddrinfo ENOTFOUND imap.example.de"), { code: "ENOTFOUND" })), NETZ_FEHLER);
  assert.equal(klartext(new Error("fetch failed")), NETZ_FEHLER);
  assert.match(klartext(Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" })), /Moment/);
  assert.match(klartext(Object.assign(new Error("x"), { code: "ENOSPC" })), /Speicherplatz/);
  assert.match(klartext(Object.assign(new Error("x"), { code: "EACCES" })), /Ordner/);
  assert.match(klartext(new SyntaxError("Unexpected token < in JSON at position 0")), /nicht lesbar/);
  assert.match(klartext({ status: 401 }), /Zugänge/);
  assert.match(klartext({ status: 429 }), /zu viele/i);
  assert.match(klartext({ status: 503 }), /später/);
  assert.match(klartext(new Error("535 5.7.8 Authentication failed")), /Passwort/);
  assert.equal(klartext(new Error("")), ALLGEMEIN);
  assert.equal(klartext(undefined), ALLGEMEIN);
  assert.equal(klartext(new Error("HTTP 500 internal")), ALLGEMEIN);
  assert.equal(klartext(new Error("at foo (C:\\x\\a.ts:3:4)")), ALLGEMEIN);
  assert.equal(klartext(new Error("Bitte schreibe zuerst einen Text.")), "Bitte schreibe zuerst einen Text.");
  // eigene Meldungen bleiben, auch mit Namen wie „Null“ oder „Stack“ darin
  assert.equal(klartext(new Error("Kontakt Stack Null hat keine Adresse. Bitte ergänze sie.")), "Kontakt Stack Null hat keine Adresse. Bitte ergänze sie.");
  assert.match(klartext(new Error("UNIQUE constraint failed: contacts.email")), /gibt es schon/);
  assert.match(klartext(Object.assign(new Error("database or disk is full"), { code: "ERR_SQLITE_ERROR" })), /Speicherplatz/);
});

// Alle fest geschriebenen Meldungen im Quelltext: kein Fachwort, kein Rohtext.
function dateien(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) return dateien(p);
    return p.endsWith(".ts") && !p.endsWith(".test.ts") && !p.endsWith("texte.ts") && !/dauerlauf|drill-child/.test(p) ? [p] : [];
  });
}

test("Fest geschriebene Fehlermeldungen enthalten keine Fachwörter", () => {
  const muster = [
    /new Error\(\s*(["`])((?:\\.|(?!\1)[^\\])*)\1/g,
    /error:\s*(["`])((?:\\.|(?!\1)[^\\])*)\1/g,
  ];
  const schlecht: string[] = [];
  const ohneSchritt: string[] = [];
  let n = 0;
  for (const f of dateien(path.join(import.meta.dirname))) {
    const src = readFileSync(f, "utf8");
    for (const re of muster) for (const m of src.matchAll(re)) {
      const text = m[2].replace(/\$\{[^}]*\}/g, "");
      if (!/[a-zäöü]{3}/i.test(text)) continue;
      n++;
      // Jede Meldung nennt einen nächsten Schritt („Bitte …“) oder sagt klar, dass nichts zu tun ist
      if (!/\bBitte\b|bitte|[Mm]orgen|Moment|Starte|schon\b|nicht mehr|kein|nicht möglich|Übersprungen|\./.test(text)) ohneSchritt.push(`${path.relative(import.meta.dirname, f)}: ${text}`);
      if (VERBOTENE_WOERTER.test(text)) schlecht.push(`${path.relative(import.meta.dirname, f)}: ${text}`);
    }
  }
  assert.ok(n > 100, `zu wenige Meldungen gefunden (${n})`);
  assert.deepEqual(schlecht, [], "Diese Meldungen enthalten Fachwörter oder Rohtext:\n" + schlecht.join("\n"));
  assert.deepEqual(ohneSchritt, [], "Diese Meldungen sagen nicht, was zu tun ist:\n" + ohneSchritt.join("\n"));
});
