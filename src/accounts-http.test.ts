// Startet den echten Server und prüft, dass Kontakte, Kampagnen und Warteschlange je LinkedIn-Konto getrennt bleiben.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";

const dir = ".test-data/accounts-http-" + process.pid;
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
async function call(method: string, path: string, body?: unknown, account?: number) {
  const r = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json", ...(account ? { "x-account": String(account) } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}

test("Konten sind in Kontakten, Kampagnen, Eintragen und Status getrennt", async () => {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + "/api/team/me")).ok) break; } catch { /* noch nicht bereit */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  const me = await call("GET", "/api/team/me");
  assert.equal(me.body.role, "owner", out);
  assert.deepEqual(me.body.accounts.map((a: any) => a.id), [1]);

  const b = (await call("POST", "/api/team/accounts", { name: "Zweit" })).body.id as number;
  const csv = (rows: string[]) => ["first_name,last_name,company,linkedin_url,email", ...rows].join("\n");
  const imp = (account: number, text: string) =>
    fetch(base + "/api/contacts/import", { method: "POST", headers: { "content-type": "text/csv", "x-account": String(account) }, body: text }).then((r) => r.json()) as Promise<any>;
  await imp(1, csv(["Anna,Eins,ACME,https://www.linkedin.com/in/anna-eins/,a@example.com"]));
  const second = await imp(b, csv([
    "Bernd,Zwei,Beta,https://www.linkedin.com/in/bernd-zwei/,b@example.com",
    "Anna,Doppelt,Evil,https://www.linkedin.com/in/anna-eins/,evil@example.com", // gehört schon zu Konto 1
  ]));
  assert.equal(second.imported, 1, JSON.stringify(second));
  assert.equal(second.otherAccount, 1);

  const c1 = (await call("GET", "/api/contacts")).body, c2 = (await call("GET", "/api/contacts", undefined, b)).body;
  assert.deepEqual(c1.map((c: any) => c.first_name), ["Anna"]);
  assert.deepEqual(c2.map((c: any) => c.first_name), ["Bernd"]);
  assert.equal(c1[0].company, "ACME", "fremder Import überschreibt nichts");

  // Kampagnen getrennt, fremde Kampagne ist "nicht gefunden"
  const camp1 = (await call("POST", "/api/campaigns", { name: "K1", steps: [{ type: "visit" }] })).body.id;
  const campB = (await call("POST", "/api/campaigns", { name: "KB", steps: [{ type: "visit" }] }, b)).body.id;
  assert.deepEqual((await call("GET", "/api/campaigns")).body.map((c: any) => c.name), ["K1"]);
  assert.deepEqual((await call("GET", "/api/campaigns", undefined, b)).body.map((c: any) => c.name), ["KB"]);
  assert.equal((await call("POST", `/api/campaigns/${campB}/enroll`, { contactIds: "all" })).status, 400);
  assert.equal((await call("GET", `/api/campaigns/${campB}/enrollments`)).status, 400);
  assert.equal((await call("POST", `/api/campaigns/${campB}/active`, { active: false })).status, 400);

  // Kontakte eines anderen Kontos werden nie eingetragen
  const annaId = c1[0].id;
  assert.equal((await call("POST", `/api/campaigns/${campB}/enroll`, { contactIds: [annaId] }, b)).body.enrolled, 0);
  assert.equal((await call("POST", `/api/campaigns/${campB}/enroll`, { contactIds: "all" }, b)).body.enrolled, 1);
  assert.equal((await call("POST", `/api/campaigns/${camp1}/enroll`, { contactIds: "all" })).body.enrolled, 1);

  // Fremde Kontakte lassen sich weder ändern noch löschen
  assert.equal((await call("PATCH", `/api/contacts/${annaId}`, { company: "X" }, b)).status, 400);
  await call("DELETE", `/api/contacts/${annaId}`, undefined, b);
  assert.equal((await call("GET", "/api/contacts")).body.length, 1);
  assert.equal((await call("GET", `/api/contacts/${annaId}/history`, undefined, b)).body.length, 0);

  // Status und Warteschlange je Konto
  const s1 = (await call("GET", "/api/status")).body, sB = (await call("GET", "/api/status", undefined, b)).body;
  assert.equal(s1.accountId, 1); assert.equal(sB.accountId, b);
  assert.equal(s1.activeCampaigns, 1); assert.equal(sB.activeCampaigns, 1);
  assert.equal((await call("GET", "/api/queue")).body.items.every((i: any) => i.campaign_name === "K1"), true);
  assert.equal((await call("GET", "/api/queue", undefined, b)).body.items.every((i: any) => i.campaign_name === "KB"), true);

  // Pause und Limits je Konto
  await call("POST", "/api/pause", {}, b);
  assert.equal((await call("GET", "/api/status", undefined, b)).body.pause.paused, true);
  assert.equal((await call("GET", "/api/status")).body.pause.paused, false);
  await call("POST", "/api/settings", { limits: { daily: { invite: 3 } } }, b);
  assert.equal((await call("GET", "/api/status", undefined, b)).body.limits.daily.invite, 3);
  assert.notEqual((await call("GET", "/api/status")).body.limits.daily.invite, 3);

  // Arbeitszeit über Mitternacht wird klar abgelehnt statt still gekürzt
  const night = await call("POST", "/api/settings", { limits: { workingHours: { start: 20, end: 3 } } }, b);
  assert.equal(night.status, 400);
  assert.match(night.body.error, /Mitternacht/);
  assert.equal((await call("GET", "/api/status", undefined, b)).body.limits.workingHours.start, 9);
  assert.equal((await call("POST", "/api/settings", { limits: { workingHours: { start: 20, end: 24 } } }, b)).status, 200);
});

test("E-Mail-Dublettenprüfung beim Bearbeiten sucht nur im eigenen Konto", async () => {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + "/api/team/me")).ok) break; } catch { /* noch nicht bereit */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  const b = (await call("POST", "/api/team/accounts", { name: "Dublette" })).body.id as number;
  const imp = (account: number, text: string) =>
    fetch(base + "/api/contacts/import", { method: "POST", headers: { "content-type": "text/csv", "x-account": String(account) }, body: text }).then((r) => r.json()) as Promise<any>;
  const head = "first_name,last_name,company,linkedin_url,email";
  await imp(1, [head, "Dora,Eins,ACME,https://www.linkedin.com/in/dora-eins/,dublette@example.com", "Dirk,Eins,ACME,https://www.linkedin.com/in/dirk-eins/,"].join("\n"));
  await imp(b, [head, "Dana,Zwei,Beta,https://www.linkedin.com/in/dana-zwei/,"].join("\n"));
  const id1 = ((await call("GET", "/api/contacts")).body as any[]).find((c) => c.first_name === "Dirk").id;
  const idB = ((await call("GET", "/api/contacts", undefined, b)).body as any[]).find((c) => c.first_name === "Dana").id;
  // Gleiche Adresse gehört in Konto 1 schon Dora: dort gibt es den Hinweis
  const same = await call("PATCH", `/api/contacts/${id1}`, { email: "dublette@example.com" });
  assert.equal(same.status, 400);
  assert.match(JSON.stringify(same.body), /anderen Kontakt/);
  // Im anderen Konto ist dieselbe Adresse frei: kein Treffer aus dem fremden Konto
  const other = await call("PATCH", `/api/contacts/${idB}`, { email: "Dublette@example.com" }, b);
  assert.equal(other.status, 200, JSON.stringify(other.body));
});
