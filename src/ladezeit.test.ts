// Grenzwerte für die Ladezeit (Schritt 56): große Bestände, echter Server, Browser.
// Gemessen wird bis eine Seite „bedienbar“ ist (erste echte Zeile sichtbar, Platzhalter weg). Die Grenzen sind
// großzügig (langsame Prüf-Rechner), fangen aber grobe Rückschritte ab, etwa wenn die Startseite wieder die
// ganze Kontaktliste lädt. Genaue Werte: npx tsx scripts/ladezeit.ts (Bericht in docs/ladezeit.md).
import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { existsSync } from "node:fs";
import { messen, type Ergebnis } from "../scripts/ladezeit.ts";

const exe = ["/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell", "/opt/pw-browsers/chromium"].find((x) => existsSync(x));
let grund = "";
try { const b = await chromium.launch(exe ? { executablePath: exe } : {}); await b.close(); } catch { grund = "Kein Browser installiert (z. B. in der Prüfung auf GitHub)"; }

// Grenzen in Millisekunden bis bedienbar (Ziel im Fahrplan: unter 2 Sekunden)
const GRENZE: Record<string, number> = { Start: 1500, Kontakte: 2000, Kalender: 1500, "Neue Kampagne": 1500, Inbox: 2000, "Handy-App": 2000 };
// Die Startseite darf nur wenig laden: die ganze Kontaktliste (Megabytes) gehört nicht dorthin
const MAX_KB: Record<string, number> = { Start: 1500, "Neue Kampagne": 1500, "Handy-App": 1500 };

test("Ladezeit bei 10.000 Kontakten und 1.500 Unterhaltungen bleibt unter den Grenzwerten", { skip: grund || false, timeout: 240000 }, async () => {
  const e: Ergebnis = await messen({ kontakte: 10000, unterhaltungen: 1500, wiederholungen: 1 });
  for (const m of e.messungen) {
    assert.ok(m.bedienbarMs < GRENZE[m.seite], `${m.seite} (${m.profil}) brauchte ${m.bedienbarMs} ms bis bedienbar, erlaubt ${GRENZE[m.seite]} ms`);
    if (MAX_KB[m.seite]) assert.ok(m.kb < MAX_KB[m.seite], `${m.seite} lud ${m.kb} KB, erlaubt ${MAX_KB[m.seite]} KB (lädt sie wieder die ganze Kontaktliste?)`);
  }
  const kontakte = e.api.find((a) => a.pfad === "/api/contacts")!;
  assert.ok(kontakte.ms < 1500, `Kontaktliste brauchte ${kontakte.ms} ms`);
});
