// Große Datenmengen: 10.000 Kontakte importieren, eintragen, auflisten, Antworten werden eingepackt.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import zlib from "node:zlib";

const dir = ".test-data/performance-" + process.pid;
const port = 3900 + (process.pid % 90);
const child = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
  env: { ...process.env, DATA_DIR: dir, PORT: String(port), REMOTE_HOST: "", OB_SHUTDOWN_TOKEN: "" },
  stdio: ["ignore", "pipe", "pipe"],
});
let out = "";
child.stdout.on("data", (d) => (out += d));
child.stderr.on("data", (d) => (out += d));
after(() => { child.kill(); rmSync(dir, { recursive: true, force: true }); });
const base = `http://localhost:${port}`;
const json = { "content-type": "application/json" };

async function ready() {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + "/api/team/me")).ok) return; } catch { /* noch nicht bereit */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.fail("Server startet nicht: " + out);
}

test("10.000 Kontakte: Import, Eintragen und Mitgliederliste bleiben schnell und stimmig", async () => {
  await ready();
  const N = 10000;
  let csv = "first_name,last_name,company,linkedin_url,email\n";
  for (let i = 0; i < N; i++) csv += `A${i},B${i},Firma ${i % 50},https://www.linkedin.com/in/perf-${i},\n`;
  const imp = await fetch(base + "/api/contacts/import", { method: "POST", headers: { "content-type": "text/csv" }, body: csv });
  assert.equal((await imp.json() as any).imported, N);

  const camp = await (await fetch(base + "/api/campaigns", { method: "POST", headers: json, body: JSON.stringify({ name: "Perf", steps: [{ type: "visit" }] }) })).json() as any;
  const t0 = Date.now();
  const enr = await (await fetch(`${base}/api/campaigns/${camp.id}/enroll`, { method: "POST", headers: json, body: JSON.stringify({ contactIds: "all" }) })).json() as any;
  assert.equal(enr.enrolled, N);
  assert.ok(Date.now() - t0 < 20000, `Eintragen dauerte ${Date.now() - t0} ms`);

  // schlanke Mitgliederliste statt jede Kampagne einzeln mit allen Spalten
  const members = await (await fetch(base + "/api/campaigns/members")).json() as any[];
  assert.equal(members.length, N);
  assert.deepEqual(Object.keys(members[0]).sort(), ["campaign_id", "contact_id", "state"]);

  const t1 = Date.now();
  const all = await (await fetch(base + "/api/contacts")).json() as any[];
  assert.equal(all.length, N);
  assert.ok(Date.now() - t1 < 15000, `Kontaktliste dauerte ${Date.now() - t1} ms`);
});

test("Große Antworten und Seiten kommen gepackt und unverändert an", async () => {
  await ready();
  const plain = await (await fetch(base + "/api/contacts", { headers: { "accept-encoding": "identity" } })).text();
  const res = await fetch(base + "/api/contacts", { headers: { "accept-encoding": "gzip" } });
  // fetch entpackt selbst; die Rohgröße zeigt der Aufruf per http
  assert.equal(await res.text(), plain);
  const raw = await new Promise<{ enc: string | undefined; len: number }>((resolve, reject) => {
    import("node:http").then(({ get }) => get(`${base}/campaigns.html`, { headers: { "accept-encoding": "gzip" } }, (r) => {
      const chunks: Buffer[] = [];
      r.on("data", (c) => chunks.push(c));
      r.on("end", () => {
        const body = Buffer.concat(chunks);
        resolve({ enc: r.headers["content-encoding"], len: zlib.gunzipSync(body).length });
      });
    }).on("error", reject));
  });
  assert.equal(raw.enc, "gzip");
  const orig = await (await fetch(`${base}/campaigns.html`, { headers: { "accept-encoding": "identity" } })).text();
  assert.equal(raw.len, Buffer.byteLength(orig));
});

test("Kleine Antworten und Teilabrufe bleiben ungepackt", async () => {
  await ready();
  const { get } = await import("node:http");
  const head = (path: string, headers: Record<string, string>) => new Promise<{ enc?: string; status?: number }>((resolve, reject) => {
    get(base + path, { headers: { "accept-encoding": "gzip", ...headers } }, (r) => { r.resume(); r.on("end", () => resolve({ enc: r.headers["content-encoding"] as string | undefined, status: r.statusCode })); }).on("error", reject);
  });
  assert.equal((await head("/api/campaigns", {})).enc, undefined); // unter 1 KB
  const part = await head("/campaigns.html", { range: "bytes=0-99" });
  assert.equal(part.status, 206);
  assert.equal(part.enc, undefined);
});
