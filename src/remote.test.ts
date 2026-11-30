import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { db } from "./db.ts";
import { localOnly } from "./security.ts";
import { authRouter, resetLoginFails, setPassword, SESSION_COOKIE } from "./remote.ts";

const REMOTE = "mein-pc.tailnet.ts.net";
process.env.REMOTE_HOST = `https://${REMOTE}/`;

type Res = { status: number; headers: http.IncomingHttpHeaders; body: string };

type Send = (o: { method?: string; path: string; host?: string; headers?: Record<string, string>; body?: string }) => Promise<Res>;
async function withServer(fn: (send: Send, tunnelPort: number, localPort: number) => Promise<void>) {
  const app = express();
  app.use(localOnly);
  app.use(express.json());
  app.use("/api/auth", authRouter);
  app.get("/api/status", (_req, res) => res.json({ geheim: true }));
  app.post("/api/pause", (_req, res) => res.json({ ok: true }));
  app.get("/campaigns.html", (_req, res) => res.send("<html>Kampagnen</html>"));
  app.get("/login.html", (_req, res) => res.send("<html>Login</html>"));
  // wie in server.ts: ein lokaler Eingang und ein eigener Eingang für den Tunnel
  const server = app.listen(0, "127.0.0.1");
  const tunnel = app.listen(0, "127.0.0.1");
  await Promise.all([server, tunnel].map((s) => new Promise((r) => s.once("listening", r))));
  const localPort = (server.address() as AddressInfo).port;
  const tunnelPort = (tunnel.address() as AddressInfo).port;
  process.env.REMOTE_PORT = String(tunnelPort);
  const send = ({ method = "GET", path, host, headers = {}, body }: {
    method?: string; path: string; host?: string; headers?: Record<string, string>; body?: string;
  }) => new Promise<Res>((resolve, reject) => {
    // Host "localhost…" heißt hier: am PC selbst über den lokalen Eingang; sonst über den Tunnel
    const local = host?.startsWith("localhost") ?? false;
    const r = http.request({ host: "127.0.0.1", port: local ? localPort : tunnelPort, path, method,
      headers: { Host: host ?? REMOTE, ...headers } }, (res) => {
      let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: b }));
    });
    r.on("error", reject);
    r.end(body);
  });
  try { await fn(send, tunnelPort, localPort); } finally { server.close(); tunnel.close(); }
}

const json = { "Content-Type": "application/json", Origin: `https://${REMOTE}` };

test("Fernzugriff: ohne Login keine Daten, mit Login schon", async () => {
  resetLoginFails();
  setPassword("richtig-langes-passwort");
  await withServer(async (send) => {
    // fremder Host bleibt gesperrt
    assert.equal((await send({ path: "/api/status", host: "evil.example" })).status, 403);
    // freigegebener Host ohne Login
    assert.equal((await send({ path: "/api/status" })).status, 401);
    const page = await send({ path: "/campaigns.html#k3" });
    assert.equal(page.status, 302);
    assert.match(String(page.headers.location), /^\/login\.html\?next=%2Fcampaigns\.html/);
    assert.equal((await send({ path: "/login.html" })).status, 200);
    // lokal geht alles wie bisher ohne Login
    assert.equal((await send({ path: "/api/status", host: "localhost:3000" })).status, 200);

    // falsches Passwort
    const bad = await send({ method: "POST", path: "/api/auth/login", headers: json, body: JSON.stringify({ password: "falsch" }) });
    assert.equal(bad.status, 401);
    // Login von fremdem Origin abgelehnt
    const csrf = await send({ method: "POST", path: "/api/auth/login",
      headers: { ...json, Origin: "https://boese.example" }, body: JSON.stringify({ password: "richtig-langes-passwort" }) });
    assert.equal(csrf.status, 403);
    // ohne Origin ebenfalls abgelehnt
    const noOrigin = await send({ method: "POST", path: "/api/auth/login",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: "richtig-langes-passwort" }) });
    assert.equal(noOrigin.status, 403);

    const ok = await send({ method: "POST", path: "/api/auth/login", headers: json, body: JSON.stringify({ password: "richtig-langes-passwort" }) });
    assert.equal(ok.status, 200);
    const setCookie = String(ok.headers["set-cookie"]);
    assert.match(setCookie, new RegExp(`^${SESSION_COOKIE}=`));
    for (const flag of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/"]) assert.ok(setCookie.includes(flag), flag);
    const cookie = setCookie.split(";")[0];

    const st = await send({ path: "/api/status", headers: { Cookie: cookie } });
    assert.equal(st.status, 200);
    assert.equal(st.headers["cache-control"], "no-store");
    assert.equal((await send({ method: "POST", path: "/api/pause", headers: { ...json, Cookie: cookie }, body: "{}" })).status, 200);
    // gültiges Cookie, aber fremder Origin: trotzdem gesperrt
    assert.equal((await send({ method: "POST", path: "/api/pause",
      headers: { ...json, Origin: "https://boese.example", Cookie: cookie }, body: "{}" })).status, 403);
    // Passwort lässt sich aus der Ferne nicht ändern
    assert.equal((await send({ method: "POST", path: "/api/auth/password", headers: { ...json, Cookie: cookie },
      body: JSON.stringify({ password: "anderes-langes-passwort" }) })).status, 403);

    // Abmelden macht das Cookie ungültig
    assert.equal((await send({ method: "POST", path: "/api/auth/logout", headers: { ...json, Cookie: cookie }, body: "{}" })).status, 200);
    assert.equal((await send({ path: "/api/status", headers: { Cookie: cookie } })).status, 401);
  });
});

test("Fernzugriff: nach 5 Fehlversuchen gesperrt", async () => {
  resetLoginFails();
  setPassword("richtig-langes-passwort");
  await withServer(async (send) => {
    const tryPw = (password: string) => send({ method: "POST", path: "/api/auth/login", headers: json, body: JSON.stringify({ password }) });
    for (let i = 0; i < 5; i++) assert.equal((await tryPw("falsch")).status, 401);
    const blocked = await tryPw("richtig-langes-passwort");
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers["retry-after"]) > 0);
  });
  resetLoginFails();
});

test("Passwort setzen: Mindestlänge und neues Passwort meldet alle Geräte ab", async () => {
  resetLoginFails();
  assert.throws(() => setPassword("kurz"), /mindestens/);
  setPassword("erstes-langes-passwort");
  await withServer(async (send) => {
    const ok = await send({ method: "POST", path: "/api/auth/login", headers: json, body: JSON.stringify({ password: "erstes-langes-passwort" }) });
    const cookie = String(ok.headers["set-cookie"]).split(";")[0];
    assert.equal((await send({ path: "/api/status", headers: { Cookie: cookie } })).status, 200);
    // am PC (localhost) neues Passwort setzen
    const local = await send({ method: "POST", path: "/api/auth/password", host: "localhost:3000",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: "zweites-langes-passwort" }) });
    assert.equal(local.status, 200);
    assert.equal((await send({ path: "/api/status", headers: { Cookie: cookie } })).status, 401);
  });
});

test("Fernzugriff: über den Tunnel hilft kein gefälschter Host-Kopf", async () => {
  resetLoginFails();
  setPassword("richtig-langes-passwort");
  await withServer(async (_send, tunnelPort) => {
    const raw = (method: string, path: string, host: string, body?: string) => new Promise<number>((resolve, reject) => {
      const r = http.request({ host: "127.0.0.1", port: tunnelPort, path, method,
        headers: { Host: host, "Content-Type": "application/json" } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
      r.on("error", reject); r.end(body);
    });
    for (const h of ["localhost", "localhost:3000", "127.0.0.1"]) {
      assert.equal(await raw("GET", "/api/status", h), 403, h);
      assert.equal(await raw("POST", "/api/auth/password", h, JSON.stringify({ password: "angreifer-passwort" })), 403, h);
    }
  });
  // und der lokale Eingang nimmt den Tunnel-Host nicht an
  await withServer(async (_send, _tunnelPort, localPort) => {
    const status = await new Promise<number>((resolve, reject) => {
      const r = http.request({ host: "127.0.0.1", port: localPort, path: "/api/status", headers: { Host: REMOTE } },
        (res) => { res.resume(); resolve(res.statusCode ?? 0); });
      r.on("error", reject); r.end();
    });
    assert.equal(status, 403);
  });
});

test("REMOTE_HOST darf Schema, Port und Schrägstrich enthalten", async () => {
  const { remoteHosts } = await import("./remote.ts");
  const before = process.env.REMOTE_HOST;
  process.env.REMOTE_HOST = "https://Mein-PC.tailnet.ts.net:8443/, zweiter.ts.net";
  assert.deepEqual(remoteHosts(), ["mein-pc.tailnet.ts.net", "zweiter.ts.net"]);
  process.env.REMOTE_HOST = before;
});

test("Erstes Passwort vom Handy: nur mit dem eigenen Tailscale-Konto und nur solange keins existiert", async () => {
  const before = process.env.REMOTE_TAILSCALE_USER;
  try {
    await withServer(async (send) => {
      const id = (login: string, extra: Record<string, string> = {}) => ({ "Tailscale-User-Login": login, ...extra });
      const setup = (headers: Record<string, string>, password = "ein-langes-passwort", origin = `https://${REMOTE}`) =>
        send({ method: "POST", path: "/api/auth/setup", body: JSON.stringify({ password }),
          headers: { "Content-Type": "application/json", Origin: origin, ...headers } });
      const status = async (headers: Record<string, string> = {}) => JSON.parse((await send({ path: "/api/auth/status", headers })).body);
      db.prepare("DELETE FROM settings WHERE key = 'remotePassword'").run();
      db.prepare("DELETE FROM remote_sessions").run();

      // ohne Einstellung geht nichts
      delete process.env.REMOTE_TAILSCALE_USER;
      assert.equal((await status(id("sascha@example.com"))).canSetup, false);
      assert.equal((await setup(id("sascha@example.com"))).status, 403);

      process.env.REMOTE_TAILSCALE_USER = "Sascha@Example.com";
      assert.equal((await status()).canSetup, false);
      assert.equal((await status(id("fremder@example.com"))).canSetup, false);
      assert.equal((await status(id("sascha@example.com"))).canSetup, true);
      // fremdes Konto, Funnel, fremder Origin, zu kurz: abgelehnt
      assert.equal((await setup(id("fremder@example.com"))).status, 403);
      assert.equal((await setup(id("sascha@example.com", { "Tailscale-Funnel-Request": "?1" }))).status, 403);
      assert.equal((await setup(id("sascha@example.com"), "ein-langes-passwort", "https://evil.example")).status, 403);
      assert.equal((await setup(id("sascha@example.com"), "kurz")).status, 400);
      assert.equal((await status(id("sascha@example.com"))).passwordSet, false);
      // am PC (lokaler Eingang) nicht über diesen Weg
      assert.equal((await send({ method: "POST", path: "/api/auth/setup", host: "localhost", body: JSON.stringify({ password: "ein-langes-passwort" }),
        headers: { "Content-Type": "application/json", ...id("sascha@example.com") } })).status, 403);

      // richtig: Passwort gesetzt, Sitzung da
      const ok = await setup(id("sascha@example.com"));
      assert.equal(ok.status, 200);
      const cookie = String(ok.headers["set-cookie"]?.[0] ?? "").split(";")[0];
      assert.ok(cookie.startsWith(SESSION_COOKIE));
      assert.equal((await send({ path: "/api/status", headers: { Cookie: cookie } })).status, 200);
      // danach nie wieder über diesen Weg, auch nicht mit dem richtigen Konto
      assert.equal((await status(id("sascha@example.com"))).canSetup, false);
      assert.equal((await setup(id("sascha@example.com"), "ein-anderes-passwort")).status, 403);
      // Anmeldung mit dem gesetzten Passwort geht
      resetLoginFails();
      const login = await send({ method: "POST", path: "/api/auth/login", body: JSON.stringify({ password: "ein-langes-passwort" }),
        headers: { "Content-Type": "application/json", Origin: `https://${REMOTE}` } });
      assert.equal(login.status, 200);
    });
  } finally {
    if (before === undefined) delete process.env.REMOTE_TAILSCALE_USER; else process.env.REMOTE_TAILSCALE_USER = before;
    db.prepare("DELETE FROM settings WHERE key = 'remotePassword'").run();
    db.prepare("DELETE FROM remote_sessions").run();
  }
});
