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
