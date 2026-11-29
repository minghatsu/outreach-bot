import test from "node:test";
import assert from "node:assert/strict";
import { setSetting } from "./db.ts";
import { CHANGES, cmpVersion, markVersionSeen, updateNotice } from "./version.ts";

test("Versionen werden als Zahlen verglichen", () => {
  assert.ok(cmpVersion("0.4.10", "0.4.9") > 0);
  assert.ok(cmpVersion("1.0.0", "0.99.99") > 0);
  assert.equal(cmpVersion("0.4.0-build.5", "0.4.0"), 0);
});

test("Nach einem Update erscheint der Hinweis mit den Neuerungen, bis er bestätigt ist", () => {
  setSetting("seenVersion", "0.4.0");
  const n = updateNotice("0.4.57");
  assert.equal(n?.version, "0.4.57");
  assert.deepEqual(n?.items, CHANGES.find((c) => c.version === "0.4.1")!.items, "nur das, was nach 0.4.0 kam");
  assert.equal(updateNotice("0.4.0"), null, "gleiche Version: kein Hinweis");
  markVersionSeen("0.4.57");
  assert.equal(updateNotice("0.4.57"), null);
  assert.deepEqual(updateNotice("0.4.58")?.items, ["Kleinere Verbesserungen und Fehlerbehebungen"]);
});
