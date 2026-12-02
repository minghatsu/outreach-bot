// Vor einem Update fragt das Windows-Programm: läuft gerade etwas? Und: bitte Datenbank sichern.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readdirSync, rmSync } from "node:fs";

const dir = ".test-data/app-update-" + process.pid;
const port = 3100 + (process.pid % 400);
const token = "t".repeat(40);
const child = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
  env: { ...process.env, DATA_DIR: dir, PORT: String(port), REMOTE_HOST: "", OB_SHUTDOWN_TOKEN: token },
  stdio: ["ignore", "pipe", "pipe"],
});
after(() => { child.kill(); rmSync(dir, { recursive: true, force: true }); });
const base = `http://127.0.0.1:${port}`;
const post = (path: string, tok: string) =>
  fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: tok }) });

test("Update-Vorbereitung: nur mit Token, meldet Ruhe und sichert die Datenbank", async () => {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + "/api/status")).ok) break; } catch { /* noch nicht bereit */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.equal((await post("/api/app/busy", "falsch")).status, 404);
  assert.equal((await post("/api/app/backup", "falsch")).status, 404);
  const busy = await post("/api/app/busy", token);
  assert.equal(busy.status, 200);
  assert.deepEqual(await busy.json(), { busy: false });
  const b = await post("/api/app/backup", token);
  assert.equal(b.status, 200);
  const body = await b.json() as { ok: boolean; name: string };
  assert.match(body.name, /-vorher$/);
  const sicherungen = dir + "/Sicherungen";
  assert.ok(existsSync(sicherungen + "/" + body.name + "/outreach.db"), readdirSync(dir).join(","));
});
