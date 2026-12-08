import { test } from "node:test";
import assert from "node:assert/strict";
import { notifyInbound, notificationsAfter, saveNotifySettings, notifySettings } from "./notify.ts";

test("Meldungen: Kanal und Postfach lassen sich abschalten", () => {
  saveNotifySettings({ windows: true, email: true, linkedin: true, mutedAccounts: [] });
  const a = notifyInbound({ channel: "email", conversationId: 7, name: "Anna", preview: "Hallo\n  Welt", account: "me@x.de" });
  assert.ok(a);
  assert.equal(a!.url, "/inbox.html#c7");
  assert.equal(a!.text, "Hallo Welt");
  saveNotifySettings({ mutedAccounts: ["ME@x.de"] });
  assert.equal(notifyInbound({ channel: "email", conversationId: 8, name: "B", preview: "x", account: "me@x.de" }), null);
  saveNotifySettings({ mutedAccounts: [], linkedin: false });
  assert.equal(notifyInbound({ channel: "linkedin", conversationId: 9, name: "C", preview: "x" }), null);
  saveNotifySettings({ windows: false });
  assert.equal(notifyInbound({ channel: "email", conversationId: 10, name: "D", preview: "x" }), null);
  assert.deepEqual(notificationsAfter(a!.id), []);
  assert.equal(notifySettings().windows, false);
  saveNotifySettings({ windows: true, linkedin: true });
});

test("Vorschau aus: Windows-Meldung ohne Namen und Text", () => {
  saveNotifySettings({ windows: true, email: true, linkedin: true, mutedAccounts: [], showPreview: false });
  const a = notifyInbound({ channel: "linkedin", conversationId: 5, name: "Anna Geheim", preview: "Vertraulicher Text" });
  assert.ok(a);
  assert.equal(a!.title, "Neue Nachricht");
  assert.ok(!JSON.stringify(a).includes("Anna") && !JSON.stringify(a).includes("Vertraulich"));
  saveNotifySettings({ showPreview: true });
  assert.match(notifyInbound({ channel: "linkedin", conversationId: 5, name: "Anna", preview: "Hi" })!.title, /Anna/);
  // ungültiger Wert ändert nichts
  saveNotifySettings({ showPreview: "nein" as unknown as boolean });
  assert.equal(notifySettings().showPreview, true);
});

test("channelWanted: Kanal, Postfach und Newsletter gelten für alle Wege", async () => {
  const { channelWanted } = await import("./notify.ts");
  saveNotifySettings({ windows: true, email: true, linkedin: true, mutedAccounts: [] });
  assert.equal(channelWanted({ channel: "email", account: "me@x.de" }), true);
  assert.equal(channelWanted({ channel: "email", account: "me@x.de", bulk: true }), false);
  saveNotifySettings({ mutedAccounts: ["me@x.de"] });
  assert.equal(channelWanted({ channel: "email", account: "ME@x.de" }), false);
  saveNotifySettings({ mutedAccounts: [], linkedin: false });
  assert.equal(channelWanted({ channel: "linkedin" }), false);
  assert.equal(notifyInbound({ channel: "email", conversationId: 1, name: "N", preview: "x", bulk: true }), null);
  saveNotifySettings({ linkedin: true });
});
