import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import { emailRouter } from "./email/routes.ts";
import { loadAccounts } from "./email/accounts.ts";
import { __setAccountTester } from "./email.ts";

test("Postfächer in den Einstellungen: speichern nur nach erfolgreicher Prüfung, ändern, entfernen", async () => {
  const app = express();
  app.use(express.json());
  app.use(emailRouter);
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: (await r.json()) as Record<string, any> };
  };
  try {
    let fail = true;
    __setAccountTester(async () => { if (fail) throw new Error("Anmeldung abgelehnt"); });
    let r = await call("POST", "/api/email/accounts", { user: "Anna@Gmail.com", pass: "geheim", fromName: "Anna", dailyLimit: 25 });
    assert.equal(r.status, 400);
    assert.match(r.json.error, /abgelehnt/);
    assert.equal(loadAccounts().length, 0, "bei Fehler wird nichts gespeichert");

    fail = false;
    r = await call("POST", "/api/email/accounts", { user: "Anna@Gmail.com", pass: "geheim", fromName: "Anna", dailyLimit: 25 });
    assert.equal(r.status, 200);
    r = await call("POST", "/api/email/accounts", { user: "info@meine-firma.de", pass: "pw2", provider: "ionos" });
    assert.equal(r.status, 200);
    let acc = loadAccounts();
    assert.deepEqual(acc.map((a) => a.user), ["anna@gmail.com", "info@meine-firma.de"]);
    assert.equal(acc[0].imapHost, "imap.gmail.com");
    assert.equal(acc[1].smtpHost, "smtp.ionos.de");

    // Ändern ohne neues Passwort behält das alte
    r = await call("POST", "/api/email/accounts", { user: "anna@gmail.com", fromName: "Anna M.", dailyLimit: 10 });
    assert.equal(r.status, 200);
    acc = loadAccounts();
    const anna = acc.find((a) => a.user === "anna@gmail.com")!;
    assert.equal(anna.pass, "geheim");
    assert.equal(anna.fromName, "Anna M.");
    assert.equal(anna.dailyLimit, 10);

    r = await call("GET", "/api/email/accounts");
    assert.ok(r.json.accounts.every((a: any) => !("pass" in a)), "Passwörter werden nie ausgeliefert");
    assert.equal(r.json.accounts.length, 2);

    r = await call("DELETE", "/api/email/accounts", { user: "anna@gmail.com" });
    assert.equal(r.status, 200);
    assert.deepEqual(loadAccounts().map((a) => a.user), ["info@meine-firma.de"]);
  } finally {
    __setAccountTester(null);
    srv.close();
  }
});
