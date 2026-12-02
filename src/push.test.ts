import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import { db } from "./db.ts";
import { createECDH, randomBytes } from "node:crypto";
import webpush from "web-push";
import { isPushEndpoint, pushPayloadFor, pushRouter, sendPush } from "./push.ts";
import { onNewInbound, type NewInbound } from "./events.ts";
import * as store from "./inbox/store.ts";

test("nur echte Push-Dienste sind als Ziel erlaubt", () => {
  assert.ok(isPushEndpoint("https://fcm.googleapis.com/fcm/send/abc"));
  assert.ok(isPushEndpoint("https://web.push.apple.com/QAbc"));
  assert.ok(isPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x"));
  for (const bad of ["http://fcm.googleapis.com/x", "https://127.0.0.1/x", "https://localhost/x", "https://evilfcm.googleapis.com.evil.de/x", "https://fcm.googleapis.com:8443/x", "https://user@fcm.googleapis.com/x", "nonsense", 5]) {
    assert.equal(isPushEndpoint(bad), false, String(bad));
  }
});

test("Benachrichtigungstext: einzeln mit Absender, mehrere gebündelt", () => {
  const e = (name: string, id: number): NewInbound => ({ channel: "linkedin", conversationId: id, name, preview: "Hallo", account: null });
  assert.deepEqual(pushPayloadFor([e("Anna", 7)]), { title: "Anna · LinkedIn", body: "Hallo", tag: "conv-7", neutral: { title: "Neue Nachricht", body: "Zum Lesen die App öffnen" } });
  const p = pushPayloadFor([e("A", 1), e("B", 2), e("C", 3), e("D", 4), e("A", 1)]);
  assert.equal(p.title, "5 neue Nachrichten");
  assert.equal(p.body, "A, B, C und 1 weitere");
  assert.equal(pushPayloadFor([e("Anna", 1), e("Jonas", 2)]).body, "Anna und Jonas");
  assert.equal(pushPayloadFor([e("A", 1), e("B", 2), e("C", 3)]).body, "A, B und C");
});

test("Vorschau aus: Push enthält weder Name noch Text, an: wie bisher", async () => {
  const { saveNotifySettings } = await import("./notify.ts");
  db.prepare("DELETE FROM push_subscriptions").run();
  db.prepare("INSERT INTO push_subscriptions (endpoint, p256dh, auth) VALUES ('https://fcm.googleapis.com/fcm/send/neutral', 'a', 'b')").run();
  const sent: string[] = [];
  const fake = (async (_s: unknown, body: string) => { sent.push(body); return {} as never; }) as unknown as typeof webpush.sendNotification;
  const e = (name: string, id: number): NewInbound => ({ channel: "email", conversationId: id, name, preview: "Streng geheim", account: null });
  try {
    saveNotifySettings({ showPreview: false });
    await sendPush(pushPayloadFor([e("Anna Muster", 7)]), fake);
    await sendPush(pushPayloadFor([e("Anna Muster", 7), e("Jonas", 8)]), fake);
    await sendPush({ title: "Termin: Anna", body: "10:00 · Anna Muster", neutral: { title: "Termin-Erinnerung", body: "Zum Lesen die App öffnen" } }, fake);
    for (const b of sent) assert.ok(!/Anna|Jonas|geheim|Muster/.test(b), b);
    assert.equal(JSON.parse(sent[0]).title, "Neue Nachricht");
    assert.equal(JSON.parse(sent[1]).title, "2 neue Nachrichten");
    assert.equal(JSON.parse(sent[2]).title, "Termin-Erinnerung");
    // Meldungen ohne neutralen Ersatz (Bericht, Selbsttest) bleiben unverändert
    await sendPush({ title: "Wochenbericht", body: "5 Antworten" }, fake);
    assert.equal(JSON.parse(sent[3]).body, "5 Antworten");
    saveNotifySettings({ showPreview: true });
    await sendPush(pushPayloadFor([e("Anna Muster", 7)]), fake);
    assert.equal(JSON.parse(sent[4]).title, "Anna Muster · E-Mail");
  } finally {
    saveNotifySettings({ showPreview: true });
    db.prepare("DELETE FROM push_subscriptions").run();
  }
});

test("Schnittstelle: Anmelden, Status, Abmelden, ungültige Anmeldung", async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/push", pushRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/push`;
  const post = (p: string, body: unknown) => fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  try {
    const st = await (await fetch(`${base}/status`)).json();
    assert.ok(st.publicKey.length > 60);
    assert.equal(st.devices, 0);
    // der Schlüssel bleibt gleich
    assert.equal((await (await fetch(`${base}/status`)).json()).publicKey, st.publicKey);
    const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/xyz", keys: { p256dh: "BPk", auth: "au" } };
    assert.equal((await post("/subscribe", { subscription: { ...sub, endpoint: "https://127.0.0.1/x" } })).status, 400);
    assert.equal((await post("/subscribe", { subscription: sub, device: "Android-Handy" })).status, 200);
    assert.equal((await post("/subscribe", { subscription: sub })).status, 200);
    assert.equal((await (await fetch(`${base}/status`)).json()).devices, 1);
    await post("/unsubscribe", { endpoint: sub.endpoint });
    assert.equal((await (await fetch(`${base}/status`)).json()).devices, 0);
    // ohne Gerät schlägt der Test nicht fehl
    assert.deepEqual(await (await post("/test", {})).json(), { sent: 0, failed: 0 });
  } finally {
    server.close();
    db.prepare("DELETE FROM push_subscriptions").run();
  }
});

test("neue eingehende Nachricht löst genau ein Ereignis aus, Verlauf und eigene nicht", () => {
  const got: NewInbound[] = [];
  const off = onNewInbound((e) => got.push(e));
  try {
    const conv = store.createConversation({ channel: "email", threadKey: "mail:push-test", contactId: null, name: "Bea", address: "bea@example.com" });
    const base = { senderName: "Bea", body: "Gern, schick mir mehr", at: new Date() };
    assert.ok(store.addMessage(conv.id, { ...base, externalId: "p1", direction: "in" }));
    assert.ok(store.addMessage(conv.id, { ...base, externalId: "p2", direction: "in", historic: true }));
    assert.equal(store.addMessage(conv.id, { ...base, externalId: "p1", direction: "in" }), false);
    assert.equal(got.length, 1);
    assert.equal(got[0].name, "Bea");
    assert.equal(got[0].channel, "email");
    assert.equal(got[0].conversationId, conv.id);
  } finally {
    off();
  }
});

test("sendPush verschlüsselt und signiert mit VAPID; abgelaufene Geräte (410) werden entfernt", async () => {
  const seen: { endpoint: string; auth?: string; enc?: string; len: number }[] = [];
  const fake = (async (sub: { endpoint: string }, payload: string, opts: webpush.RequestOptions) => {
    const d = webpush.generateRequestDetails(sub as webpush.PushSubscription, payload, opts);
    seen.push({ endpoint: sub.endpoint, auth: String(d.headers.Authorization), enc: String(d.headers["Content-Encoding"]), len: (d.body as Buffer).length });
    if (sub.endpoint.endsWith("/gone")) throw Object.assign(new Error("weg"), { statusCode: 410 });
    return { statusCode: 201, body: "", headers: {} };
  }) as unknown as typeof webpush.sendNotification;
  const mk = (path: string) => {
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    const endpoint = `https://fcm.googleapis.com${path}`;
    db.prepare("INSERT INTO push_subscriptions (endpoint, p256dh, auth) VALUES (?, ?, ?)").run(
      endpoint,
      ecdh.getPublicKey().toString("base64url"),
      randomBytes(16).toString("base64url"),
    );
    return endpoint;
  };
  try {
    mk("/ok");
    const gone = mk("/gone");
    assert.deepEqual(await sendPush({ title: "Anna", body: "Hallo" }, fake), { sent: 1, failed: 1 });
    assert.equal(seen.length, 2);
    assert.ok(seen.every((x) => x.enc === "aes128gcm" && x.auth?.startsWith("vapid ") && x.len > 30));
    assert.equal(db.prepare("SELECT 1 FROM push_subscriptions WHERE endpoint = ?").get(gone), undefined);
    assert.equal((db.prepare("SELECT count(*) AS n FROM push_subscriptions").get() as { n: number }).n, 1);
  } finally {
    db.prepare("DELETE FROM push_subscriptions").run();
  }
});
