// Echter Server: Sperrliste verwalten, CSV importieren mit Zählung, Kontakte und Kampagnen respektieren sie.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";

const dir = ".test-data/blocklist-http-" + process.pid;
const port = 3100 + (process.pid % 400);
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

test("Sperrliste über die Schnittstelle", async () => {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + "/api/team/me")).ok) break; } catch { /* noch nicht bereit */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  const csv = ["first_name,last_name,company,linkedin_url,email",
    "Anna,Eins,Beispiel GmbH,https://www.linkedin.com/in/anna-eins/,a@x.de",
    "Ben,Zwei,Gut AG,https://www.linkedin.com/in/ben-zwei/,b@gesperrt.de",
    "Cora,Drei,Gut AG,https://www.linkedin.com/in/cora-drei/,c@gut.de"].join("\n");
  const first = await call("POST", "/api/contacts/import", csv, "text/csv");
  assert.equal(first.body.blocked, 0, out);

  // Liste importieren: 2 neu, 1 doppelt, 1 ungültig
  const imp = await call("POST", "/api/blocklist/import", "typ;wert\nfirma;Beispiel GmbH\ndomain;gesperrt.de\ndomain;GESPERRT.de\nperson;kaputt@", "text/csv");
  assert.equal(imp.status, 200, out);
  assert.deepEqual({ a: imp.body.added, e: imp.body.exists, i: imp.body.invalid, b: imp.body.blocked }, { a: 2, e: 1, i: 1, b: 2 });

  const list = (await call("GET", "/api/contacts")).body as any[];
  assert.deepEqual(list.filter((c) => c.blocked).map((c) => c.first_name).sort(), ["Anna", "Ben"]);

  // Erneuter Import derselben Leute meldet sie als gesperrt
  const again = await call("POST", "/api/contacts/import", csv, "text/csv");
  assert.equal(again.body.blocked, 2);

  // Kampagne: gesperrte werden nicht aufgenommen
  const k = (await call("POST", "/api/campaigns", { name: "T", steps: [{ type: "visit" }] })).body;
  const id = k.id ?? k.campaignId;
  const en = await call("POST", `/api/campaigns/${id}/enroll`, { contactIds: "all" });
  assert.deepEqual({ n: en.body.enrolled, b: en.body.blocked }, { n: 1, b: 2 }, JSON.stringify(en.body) + out);

  const items = (await call("GET", "/api/blocklist")).body;
  assert.equal(items.items.length, 2);
  assert.equal(items.contactsBlocked, 2);
  const del = await call("DELETE", "/api/blocklist/" + items.items[0].id);
  assert.equal(del.status, 200);
  assert.equal((await call("GET", "/api/blocklist")).body.items.length, 1);

  assert.equal((await call("POST", "/api/blocklist", { kind: "nonsense", values: "x" })).status, 400);
  assert.equal((await call("POST", "/api/blocklist", { kind: "keyword", values: "" })).status, 400);
});
