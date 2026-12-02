// Import-Assistent: Spalten zuordnen, Fehlerbericht mit Zeile und Grund, Rückgängig für den letzten Import.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";

const dir = ".test-data/import-assistant-" + process.pid;
const port = 3500 + (process.pid % 400);
const child = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
  env: { ...process.env, DATA_DIR: dir, PORT: String(port), REMOTE_HOST: "", OB_SHUTDOWN_TOKEN: "" },
  stdio: ["ignore", "pipe", "pipe"],
});
let out = "";
child.stdout.on("data", (d) => (out += d));
child.stderr.on("data", (d) => (out += d));
after(() => { child.kill(); rmSync(dir, { recursive: true, force: true }); });

const base = `http://localhost:${port}`;
async function call(method: string, path: string, body?: unknown, type = "application/json") {
  const r = await fetch(base + path, { method, headers: { "content-type": type }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const imp = (csv: string, map?: object, name = "liste.csv") =>
  call("POST", `/api/contacts/import?name=${encodeURIComponent(name)}${map ? `&map=${encodeURIComponent(JSON.stringify(map))}` : ""}`, csv, "text/csv");

test("Import-Assistent", async () => {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + "/api/team/me")).ok) break; } catch { /* noch nicht bereit */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  // Eine Kontaktliste mit eigenen Spaltennamen, die nicht automatisch erkannt werden
  const csv = ["Rufname;Familie;Betrieb;Netzwerk-Link;Postfach",
    "Anna;Eins;Beispiel GmbH;https://www.linkedin.com/in/anna-eins/;a@x.de",
    "Ben;Zwei;Gut AG;kein-link;b@y.de",
    "Cora;Drei;Gut AG;;kaputt@",
    "Dora;Vier;Gut AG;;",
    "Emil;Fünf;Gut AG;https://www.linkedin.com/in/emil-fuenf/;"].join("\n");

  // Ohne Zuordnung wird nichts erkannt
  const none = await imp(csv);
  assert.equal(none.body.imported, 0, out);
  assert.equal(none.body.created, 0);
  assert.equal(none.body.batch, 0); // nichts angelegt, nichts zum Zurücknehmen

  // Mit Zuordnung gelingt es
  const map = { first_name: "Rufname", last_name: "Familie", company: "Betrieb", linkedin_url: "Netzwerk-Link", email: "Postfach", position: "" };
  const r = await imp(csv, map);
  assert.equal(r.status, 200, out);
  assert.deepEqual([r.body.created, r.body.skipped], [3, 2]);
  const contacts = (await call("GET", "/api/contacts")).body as any[];
  assert.deepEqual(contacts.map((c) => c.first_name).sort(), ["Anna", "Ben", "Emil"]);
  assert.equal(contacts.find((c) => c.first_name === "Ben").linkedin_url, null);

  // Fehlerbericht: Zeile (Zeile 1 = Kopfzeile) und Grund
  const byRow = Object.fromEntries(r.body.problems.map((p: any) => [p.row, p]));
  assert.match(byRow[3].reason, /Link/); assert.equal(byRow[3].skipped, false); // Ben: Link ungültig, aber E-Mail da
  assert.match(byRow[4].reason, /E-Mail/); assert.equal(byRow[4].skipped, true);
  assert.match(byRow[5].reason, /Weder/); assert.equal(byRow[5].skipped, true);

  // Ungültige Zuordnung wird abgelehnt
  const bad = await call("POST", "/api/contacts/import?map=%5B1%5D", csv, "text/csv");
  assert.equal(bad.status >= 400, true);

  // Rückgängig entfernt genau die Kontakte dieses Imports – ältere bleiben
  const other = await imp("first_name,last_name,email\nFritz,Alt,f@alt.de", undefined, "alt.csv");
  assert.equal(other.body.created, 1);
  await call("POST", "/api/contacts/import/undo", { batch: other.body.batch }); // macht „alt.csv“ rückgängig
  // jetzt ist der Import mit Zuordnung nicht mehr der letzte, aber zuletzt wurde alt.csv zurückgenommen
  assert.deepEqual(((await call("GET", "/api/contacts")).body as any[]).map((c) => c.first_name).sort(), ["Anna", "Ben", "Emil"]);

  // Nochmals importieren (alle schon da → nichts neu) und zurücknehmen: ältere Kontakte bleiben
  const again = await imp(csv, map);
  assert.equal(again.body.created, 0);
  assert.equal(again.body.batch, 0);
  assert.equal((await call("GET", "/api/contacts/import/last")).body.id, r.body.batch); // der frühere Import bleibt zurücknehmbar

  // Neuer Import, dann Rückgängig
  const fresh = await imp("first_name,last_name,email\nGreta,Neu,g@neu.de\nHans,Neu,h@neu.de", undefined, "neu.csv");
  const last = (await call("GET", "/api/contacts/import/last")).body;
  assert.equal(last.id, fresh.body.batch); assert.equal(last.created, 2); assert.equal(last.filename, "neu.csv");
  const undo = await call("POST", "/api/contacts/import/undo", { batch: fresh.body.batch });
  assert.deepEqual(undo.body, { removed: 2, kept: 0 }, out);
  assert.deepEqual(((await call("GET", "/api/contacts")).body as any[]).map((c) => c.first_name).sort(), ["Anna", "Ben", "Emil"]);
  assert.equal((await call("POST", "/api/contacts/import/undo", {})).status >= 400, true); // ohne Import-Nummer wird nichts gelöscht
  assert.equal(((await call("GET", "/api/contacts")).body as any[]).length, 3);
});

test("Waalaxy-Import: Rückgängig entfernt auch Kontakte mit Status aus der Datei", async () => {
  const wx = ["linkedinUrl,firstName,lastName,profileStatus,prospectList",
    "https://www.linkedin.com/in/wx-eins,Willi,Eins,Replied,Messe",
    "https://www.linkedin.com/in/wx-zwei,Wanda,Zwei,Connected,Messe"].join("\n");
  const r = await imp(wx, undefined, "waalaxy.csv");
  assert.equal(r.body.created, 2, out);
  const undo = await call("POST", "/api/contacts/import/undo", { batch: r.body.batch });
  assert.deepEqual(undo.body, { removed: 2, kept: 0 }, out);
});

test("Spalten ohne Namen und doppelte Namen lassen sich zuordnen", async () => {
  const r = await imp(",Vorname,Vorname\nu@leer.de,Karl,Zweit", { email: "Spalte 1", first_name: "Vorname (2)" }, "leer.csv");
  assert.equal(r.body.created, 1, out);
  const c = ((await call("GET", "/api/contacts")).body as any[]).find((x) => x.email === "u@leer.de");
  assert.equal(c.first_name, "Zweit");
  await call("POST", "/api/contacts/import/undo", { batch: r.body.batch });
});

test("Rückgängig schützt Kontakte in Kampagnen und veraltete Import-Nummern", async () => {
  const a = await imp("first_name,last_name,email\nIna,Eins,i@eins.de\nJan,Zwei,j@zwei.de", undefined, "zwei.csv");
  const ids = ((await call("GET", "/api/contacts")).body as any[]).filter((c) => ["Ina", "Jan"].includes(c.first_name));
  const k = (await call("POST", "/api/campaigns", { name: "Schutz", steps: [{ type: "visit" }] })).body;
  await call("POST", `/api/campaigns/${k.id ?? k.campaignId}/enroll`, { contactIds: [ids.find((c) => c.first_name === "Ina").id] });
  const wrong = await call("POST", "/api/contacts/import/undo", { batch: a.body.batch + 99 });
  assert.equal(wrong.status >= 400, true);
  const undo = await call("POST", "/api/contacts/import/undo", { batch: a.body.batch });
  assert.deepEqual(undo.body, { removed: 1, kept: 1 }, out);
});
