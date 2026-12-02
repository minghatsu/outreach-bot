import { test } from "node:test";
import assert from "node:assert/strict";
import { db } from "./db.ts";
import * as cal from "./calendar/store.ts";
import { localToUtc, looksLikeScheduling, sqlToLocalText } from "./calendar/detect.ts";

test("Berliner Ortszeit wird richtig in UTC umgerechnet (Winter und Sommer)", () => {
  assert.equal(localToUtc("2026-12-01T14:30"), "2026-12-01 13:30:00");
  assert.equal(localToUtc("2026-07-01T14:30"), "2026-07-01 12:30:00");
  assert.equal(localToUtc("kaputt"), null);
  assert.match(sqlToLocalText("2026-12-01 13:30:00"), /14:30/);
});

test("Textfilter lässt Terminnachrichten durch und Smalltalk nicht", () => {
  assert.ok(looksLikeScheduling("Gerne, Donnerstag um 14 Uhr passt"));
  assert.ok(looksLikeScheduling("Können wir am 3.12. sprechen?"));
  assert.ok(!looksLikeScheduling("Danke für die Verbindung!"));
});

test("Termin anlegen, ändern, Erinnerung und Löschen", () => {
  const r = db.prepare("INSERT INTO contacts (first_name, last_name) VALUES ('Anna', 'Muster')").run();
  const a = cal.create({ title: "Gespräch", starts_at: "2099-01-01 10:00:00", contact_id: Number(r.lastInsertRowid) });
  assert.equal(a.contact_name, "Anna Muster");
  assert.equal(a.linked_name, "Anna Muster");
  assert.throws(() => cal.create({ title: "", starts_at: "2099-01-01 10:00:00" }), /Titel/);
  assert.throws(() => cal.create({ title: "x" }), /Datum/);
  assert.throws(() => cal.create({ title: "x", starts_at: "morgen" }), /Uhrzeit/);
  assert.equal(cal.create({ title: "Anfrage", status: "request" }).starts_at, null);
  assert.equal(cal.openRequests(), 1);

  const soon = cal.create({ title: "Bald", starts_at: new Date(Date.now() + 10 * 60000).toISOString().slice(0, 19).replace("T", " "), remind_min: 30 });
  assert.deepEqual(cal.dueReminders().map((x) => x.id), [soon.id]);
  cal.markReminded(soon.id);
  assert.equal(cal.dueReminders().length, 0);
  cal.update(soon.id, { starts_at: "2099-02-01 09:00:00" });
  assert.equal(cal.get(soon.id)!.reminded, 0);
  assert.throws(() => cal.update(soon.id, { status: "kaputt" as never }), /Status/);

  assert.ok(cal.list("2099-01-01 00:00:00", "2099-01-02 00:00:00").some((x) => x.id === a.id));
  cal.remove(a.id);
  assert.equal(cal.get(a.id), undefined);
});

test("Eigener Meeting-Link ersetzt den Jitsi-Raum", async () => {
  const { setSetting } = await import("./db.ts");
  assert.match(cal.create({ title: "A", starts_at: "2099-03-01 10:00:00" }).link, /^https:\/\/meet\.jit\.si\//);
  setSetting("calendarMeetingLink", "https://meet.google.com/abc-defg-hij");
  assert.equal(cal.create({ title: "B", starts_at: "2099-03-01 11:00:00" }).link, "https://meet.google.com/abc-defg-hij");
  const r = cal.create({ title: "C", status: "request" });
  assert.equal(r.link, "");
  assert.equal(cal.update(r.id, { status: "confirmed", starts_at: "2099-03-02 10:00:00" }).link, "https://meet.google.com/abc-defg-hij");
  setSetting("calendarMeetingLink", "");
});
