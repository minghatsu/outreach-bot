process.env.DATA_DIR = ".test-data/care-" + process.pid;
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import express from "express";

const { db, setAccountSetting } = await import("./db.ts");
const { withAccount } = await import("./scope.ts");
const care = await import("./care.ts");
const { nextToEnrich, backlogCount } = await import("./inbox/profile.ts");
const { mergeContacts } = await import("./merge.ts");
assert.match(process.env.DATA_DIR!, /\.test-data/);
after(() => rmSync(process.env.DATA_DIR!, { recursive: true, force: true }));

let n = 0;
const mk = (o: Record<string, unknown> = {}): number => {
  n++;
  const c = { first_name: "Vorname" + n, last_name: "Nach" + n, account_id: 1, ...o } as Record<string, unknown>;
  const cols = Object.keys(c);
  return Number(db.prepare(`INSERT INTO contacts (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`).run(...(cols.map((k) => c[k]) as never[])).lastInsertRowid);
};
const get = (id: number) => db.prepare("SELECT * FROM contacts WHERE id = ?").get(id) as Record<string, any>;
db.prepare("INSERT OR IGNORE INTO accounts (id, name) VALUES (2, 'Zweit')").run();
const log = () => (db.prepare("SELECT text FROM audit_log WHERE kind = 'care' ORDER BY id").all() as { text: string }[]).map((r) => r.text);

test("Regeln: Standardwerte und Prüfung der Eingaben", () => {
  assert.deepEqual(care.sanitizeCare(undefined), care.DEFAULT_CARE);
  const c = care.sanitizeCare({ enrich: "ja" as never, markStale: true, staleMonths: 7 });
  assert.equal(c.enrich, true);       // Unsinn → Standard
  assert.equal(c.markStale, true);
  assert.equal(c.staleMonths, 12);    // nicht in der Liste → Standard
});

test("Status nach Antwort: nur wo noch nichts steht, im Protokoll ohne Namen, je Konto getrennt", () => {
  const a = mk({ replied_at: "2026-11-01 10:00:00" });
  const b = mk({ replied_at: "2026-11-01 10:00:00", status: "not_interested" });
  const other = mk({ replied_at: "2026-11-01 10:00:00", account_id: 2 });
  const quiet = mk();
  const r = withAccount(1, () => care.applyRules());
  assert.equal(r.replied, 1);
  assert.equal(get(a).status, "replied");
  assert.equal(get(b).status, "not_interested", "manuell gesetzter Status bleibt");
  assert.equal(get(other).status, "", "anderes Konto unberührt");
  assert.equal(get(quiet).status, "");
  assert.ok(log().some((t) => t.startsWith("Konto 1: 1 Kontakt nach Antwort") && !t.includes("Vorname")));
  assert.equal(withAccount(1, () => care.applyRules()).replied, 0, "zweiter Lauf ändert nichts");
});

test("Status nach Termin: höher als Geantwortet, aber nie über Nicht interessiert oder Abgeschlossen", () => {
  const mkAppt = (id: number, status = "confirmed") => db.prepare("INSERT INTO appointments (title, contact_id, status, account_id) VALUES ('T', ?, ?, 1)").run(id, status);
  const a = mk({ status: "replied" }), b = mk({ status: "finalized" }), c = mk({ status: "not_interested" }), d = mk(), e = mk();
  [a, b, c, d].forEach((id) => mkAppt(id));
  mkAppt(e, "request"); // nur eine Anfrage: zählt noch nicht
  withAccount(1, () => care.applyRules());
  assert.equal(get(a).status, "interested");
  assert.equal(get(b).status, "finalized");
  assert.equal(get(c).status, "not_interested");
  assert.equal(get(d).status, "interested");
  assert.equal(get(e).status, "");
});

test("Regeln lassen sich je Konto ausschalten", () => {
  const a = mk({ replied_at: "2026-11-01 10:00:00" });
  withAccount(1, () => setAccountSetting("care", { statusReplied: false }));
  withAccount(1, () => care.applyRules());
  assert.equal(get(a).status, "");
  withAccount(1, () => setAccountSetting("care", {}));
  withAccount(1, () => care.applyRules());
  assert.equal(get(a).status, "replied");
});

test("Veraltet: markiert nur inaktive, ungesperrte Kontakte, nimmt die Markierung zurück und löscht nie", () => {
  const old = "2024-01-01 10:00:00";
  const stale = mk({ created_at: old });
  const blocked = mk({ created_at: old, do_not_contact: 1 });
  const fresh = mk();
  const answered = mk({ created_at: old, replied_at: "2024-02-01 10:00:00" });
  withAccount(1, () => setAccountSetting("care", { markStale: true, staleMonths: 12, statusReplied: false }));
  // Kontakte zählen als angeschrieben, wenn es eine Aktion gibt
  for (const id of [stale, blocked, fresh, answered]) db.prepare("INSERT INTO actions (type, ok, contact_id, at) VALUES ('invite', 1, ?, ?)").run(id, id === fresh ? "2026-12-01 10:00:00" : old);
  const r = withAccount(1, () => care.applyRules());
  assert.equal(get(stale).stale_why, "inaktiv");
  assert.equal(get(blocked).stale_at, "", "gesperrte Kontakte werden nicht angefasst");
  assert.equal(get(fresh).stale_at, "");
  assert.equal(get(answered).stale_at, "");
  assert.ok(r.stale >= 1);
  // wieder aktiv → Markierung verschwindet
  db.prepare("INSERT INTO actions (type, ok, contact_id) VALUES ('message', 1, ?)").run(stale);
  const r2 = withAccount(1, () => care.applyRules());
  assert.equal(get(stale).stale_at, "");
  assert.equal(r2.staleCleared, 1);
  // Profil nicht mehr da: bleibt markiert, auch wenn sonst aktiv
  db.prepare("UPDATE contacts SET enrich_tries = 2 WHERE id = ?").run(stale);
  withAccount(1, () => care.markProfileGone(stale));
  withAccount(1, () => care.applyRules());
  assert.equal(get(stale).stale_why, "profil");
  withAccount(1, () => setAccountSetting("care", { markStale: false }));
  withAccount(1, () => care.markProfileGone(fresh));
  assert.equal(get(fresh).stale_at, "", "ausgeschaltete Regel markiert nichts");
  assert.ok(db.prepare("SELECT COUNT(*) AS n FROM contacts").get());
  withAccount(1, () => setAccountSetting("care", {}));
});

test("Profildaten nach Annahme: nur frisch Angenommene, nicht gesperrte, Regel schaltbar", () => {
  const url = (s: string) => `https://www.linkedin.com/in/${s}-${process.pid}/`;
  const now = new Date().toISOString().slice(0, 19).replace("T", " ");
  const fresh = mk({ linkedin_url: url("frisch"), connection: "connected", connected_at: now });
  const oldAccept = mk({ linkedin_url: url("alt"), connection: "connected", connected_at: "2024-01-01 10:00:00" });
  const blocked = mk({ linkedin_url: url("gesperrt"), connection: "connected", connected_at: now, do_not_contact: 1 });
  const pending = mk({ linkedin_url: url("offen"), connection: "pending", connected_at: "" });
  // Profil-Abruf ohne Annahme-Regel: nichts zu tun für Kontakte ohne Unterhaltung
  withAccount(1, () => setAccountSetting("care", { enrich: false }));
  assert.equal(withAccount(1, () => nextToEnrich()), null);
  withAccount(1, () => setAccountSetting("care", {}));
  const next = withAccount(1, () => nextToEnrich());
  assert.equal(next?.id, fresh);
  assert.equal(next?.conv_id, null);
  assert.equal(withAccount(1, () => backlogCount()), 0, "Nachholtempo zählt nur Kontakte mit Unterhaltung");
  assert.ok([oldAccept, blocked, pending].every((id) => id !== next?.id));
  // Unterhaltung vorhanden: wird wie bisher geholt, gesperrte aber nicht
  db.prepare("INSERT INTO inbox_conversations (channel, thread_key, contact_id) VALUES ('linkedin', ?, ?)").run("t-" + pending + "-" + process.pid, pending);
  db.prepare("INSERT INTO inbox_conversations (channel, thread_key, contact_id) VALUES ('linkedin', ?, ?)").run("t-" + blocked + "-" + process.pid, blocked);
  assert.equal(withAccount(1, () => backlogCount()), 1);
  db.prepare("UPDATE contacts SET enriched_at = datetime('now') WHERE id IN (?, ?)").run(fresh, pending);
  assert.equal(withAccount(1, () => nextToEnrich()), null);
});

test("Dubletten: Hinweise nach Stärke, nur im eigenen Konto, „kein Duplikat“ merkt sich das", () => {
  const a = mk({ first_name: "Erika", last_name: "Muster", company: "Muster GmbH", email: "e@muster.example" });
  const b = mk({ first_name: "erika", last_name: "MUSTER", company: "Muster", linkedin_url: "https://www.linkedin.com/in/erika-muster/" });
  const c = mk({ first_name: "Erika", last_name: "Muster", company: "Andere AG" });
  const d = mk({ first_name: "Erika", last_name: "Muster", account_id: 2 });
  const e = mk({ first_name: "Max", last_name: "Mail", email: "Max@Beispiel.example", linkedin_url: "https://www.linkedin.com/in/max-1/" });
  const f = mk({ first_name: "Maximilian", last_name: "Mail", email: "max@beispiel.example" });
  const g = mk({ first_name: "Tim", last_name: "Slug", linkedin_url: "https://www.linkedin.com/in/tim-slug" });
  const h = mk({ first_name: "Timothy", last_name: "Slug", linkedin_url: "https://www.linkedin.com/in/Tim-Slug/" });
  const pairs = withAccount(1, () => care.findDuplicates());
  const has = (x: number, y: number) => pairs.find((p) => [p.a.id, p.b.id].sort().join() === [x, y].sort().join());
  assert.equal(has(a, b)?.reason, "Gleicher Name und gleiche Firma");
  assert.equal(has(a, c), undefined, "gleicher Name, aber andere Firma: kein Hinweis");
  assert.ok(![a, b, c].some((x) => has(x, d)), "anderes Konto zählt nicht");
  assert.equal(has(e, f)?.reason, "Gleiche E-Mail-Adresse");
  assert.equal(has(g, h)?.reason, "Gleiches LinkedIn-Profil");
  assert.equal(has(e, f)?.keep, e, "der Kontakt mit mehr Wissen bleibt");
  assert.ok(pairs.indexOf(has(e, f)!) < pairs.indexOf(has(a, b)!) , "Gleiche E-Mail steht vor gleichem Namen");
});

test("Zusammenführen: Unterhaltungen und Termine ziehen um, fremde Konten bleiben getrennt", () => {
  const keep = mk({ first_name: "Zora", last_name: "Zeit", linkedin_url: "https://www.linkedin.com/in/zora-zeit/" });
  const drop = mk({ first_name: "Zora", last_name: "Zeit", email: "zora@example.org", phone: "123", status: "interested", do_not_contact: 1 });
  const foreign = mk({ first_name: "Zora", last_name: "Zeit", account_id: 2 });
  db.prepare("INSERT INTO inbox_conversations (channel, thread_key, contact_id) VALUES ('email', ?, ?)").run("zz-" + process.pid, drop);
  db.prepare("INSERT INTO appointments (title, contact_id) VALUES ('Call', ?)").run(drop);
  assert.equal(mergeContacts(keep, foreign), false, "anderes Konto: abgelehnt");
  assert.equal(mergeContacts(keep, keep), false);
  assert.equal(mergeContacts(keep, drop), true);
  assert.equal(get(drop), undefined);
  const k = get(keep);
  assert.equal(k.email, "zora@example.org");
  assert.equal(k.phone, "123");
  assert.equal(k.status, "interested");
  assert.equal(k.do_not_contact, 1, "Sperre geht nie verloren");
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM inbox_conversations WHERE contact_id = ?").get(keep) as { n: number }).n, 1);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM appointments WHERE contact_id = ?").get(keep) as { n: number }).n, 1);
});

test("Routen: Einstellungen, Dubletten zusammenführen und ablehnen, Protokoll", async () => {
  const app = express();
  app.use(express.json());
  app.use((_req, res, next) => { res.locals.who = { name: "Inhaber" }; next(); });
  app.use(care.careRouter);
  const srv = app.listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const j = async (p: string, body?: unknown) => {
    const r = await fetch(base + p, { method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json() as any };
  };
  try {
    const a = mk({ first_name: "Rolf", last_name: "Route", company: "R GmbH" }), b = mk({ first_name: "Rolf", last_name: "Route", company: "R GmbH" });
    const foreign = mk({ first_name: "Rolf", last_name: "Route", account_id: 2 });
    assert.equal((await j("/api/contacts/duplicates")).body.pairs.some((p: any) => p.a.id === a && p.b.id === b), true);
    assert.equal((await j("/api/contacts/duplicates/merge", { keep: a, drop: foreign })).status, 400, "fremdes Konto");
    assert.equal((await j("/api/contacts/duplicates/merge", { keep: "1", drop: b })).status, 400);
    assert.equal((await j("/api/contacts/duplicates/ignore", { a, b })).status, 200);
    assert.equal((await j("/api/contacts/duplicates")).body.pairs.some((p: any) => p.a.id === a && p.b.id === b), false);
    const c = mk({ first_name: "Rita", last_name: "Route", company: "R GmbH" }), d = mk({ first_name: "Rita", last_name: "Route", company: "R GmbH" });
    assert.equal((await j("/api/contacts/duplicates/merge", { keep: c, drop: d })).status, 200);
    assert.equal(get(d), undefined);
    const cfg = await j("/api/care", { markStale: true, staleMonths: 6, unbekannt: 1 });
    assert.equal(cfg.body.config.markStale, true);
    assert.equal(cfg.body.config.staleMonths, 6);
    const st = (await j("/api/care")).body;
    assert.ok(st.log.some((l: any) => /Regel „Veraltete Kontakte markieren“ eingeschaltet/.test(l.text)));
    assert.ok(st.log.some((l: any) => /Kontakt \d+ in Kontakt \d+ zusammengeführt/.test(l.text)));
    assert.ok(!JSON.stringify(st.log).includes("Rita"), "Protokoll ohne Namen");
  } finally { srv.close(); }
});

test("Nachbesserungen: Sperre bleibt, Zusammenführen übernimmt Verlauf, Regel aus räumt Markierung auf", () => {
  const blocked = mk({ replied_at: "2026-11-01 10:00:00", do_not_contact: 1 });
  const later = mk({ status: "later_interested" });
  db.prepare("INSERT INTO appointments (title, contact_id, status, account_id) VALUES ('T', ?, 'confirmed', 1)").run(later);
  withAccount(1, () => care.applyRules());
  assert.equal(get(blocked).status, "", "gesperrt: kein Status");
  assert.equal(get(later).status, "later_interested", "eigener Status bleibt");
  const keep = mk(), drop = mk({ position: "Chefin", connection: "connected", replied_at: "2026-11-02 09:00:00", messaged_at: "2026-11-01 09:00:00" });
  assert.equal(mergeContacts(keep, drop), true);
  const k = get(keep);
  assert.deepEqual([k.position, k.connection, k.replied_at, k.messaged_at], ["Chefin", "connected", "2026-11-02 09:00:00", "2026-11-01 09:00:00"]);
  const s = mk({ stale_at: "2026-01-01 00:00:00", stale_why: "inaktiv" }), g = mk({ stale_at: "2026-01-01 00:00:00", stale_why: "profil" });
  withAccount(1, () => setAccountSetting("care", { markStale: false }));
  withAccount(1, () => care.applyRules());
  assert.equal(get(s).stale_at, "");
  assert.notEqual(get(g).stale_at, "");
  withAccount(1, () => setAccountSetting("care", {}));
  // einzelner Fehlversuch markiert nicht
  withAccount(1, () => setAccountSetting("care", { markStale: true }));
  const one = mk({ enrich_tries: 1 }), two = mk({ enrich_tries: 2 });
  withAccount(1, () => { care.markProfileGone(one); care.markProfileGone(two); });
  assert.equal(get(one).stale_at, ""); assert.notEqual(get(two).stale_at, "");
  withAccount(1, () => setAccountSetting("care", {}));
});

test("Sperrlisten: gesperrte Personen, Firmen und Domains werden nie besucht oder als veraltet markiert", async () => {
  const { addRule } = await import("./blocklist/store.ts");
  const now = new Date().toISOString().slice(0, 19).replace("T", " ");
  const u = (s: string) => `https://www.linkedin.com/in/${s}-sperre-${process.pid}/`;
  const mkAcc = (o: Record<string, unknown>) => mk({ connection: "connected", connected_at: now, ...o });
  const firma = mkAcc({ linkedin_url: u("firma"), company: "Sperrfirma GmbH" });
  const domain = mkAcc({ linkedin_url: u("domain"), email: "x@gesperrt-domain.example" });
  const person = mkAcc({ linkedin_url: u("person"), first_name: "Gesperrte", last_name: "Person" });
  const frei = mkAcc({ linkedin_url: u("frei") });
  addRule("company", "Sperrfirma GmbH"); addRule("domain", "gesperrt-domain.example"); addRule("person", "Gesperrte Person");
  const seen: number[] = [];
  for (let i = 0; i < 5; i++) {
    const n = withAccount(1, () => nextToEnrich());
    if (!n) break;
    seen.push(n.id);
    db.prepare("UPDATE contacts SET enriched_at = datetime('now') WHERE id = ?").run(n.id);
  }
  assert.ok(seen.includes(frei));
  assert.ok(![firma, domain, person].some((id) => seen.includes(id)), "gesperrte werden nie besucht");
  // veraltet: gesperrte Kontakte bleiben unmarkiert
  const old = "2023-01-01 10:00:00";
  const sFirma = mk({ created_at: old, company: "Sperrfirma GmbH" }), sFrei = mk({ created_at: old });
  for (const id of [sFirma, sFrei]) db.prepare("INSERT INTO actions (type, ok, contact_id, at) VALUES ('invite', 1, ?, ?)").run(id, old);
  withAccount(1, () => setAccountSetting("care", { markStale: true, statusReplied: false }));
  withAccount(1, () => care.applyRules());
  assert.equal(get(sFirma).stale_at, "");
  assert.notEqual(get(sFrei).stale_at, "");
  withAccount(1, () => setAccountSetting("care", {}));
});

test("Abnahme: Profilbesuche zählen zum Besuchslimit, Zusammenführen verliert keine Abmeldung und keine Sperre, Konten bleiben getrennt", async () => {
  const { usage, canDo, getLimits } = await import("./limits.ts");
  const { mergeDuplicates } = await import("./merge.ts");
  // Besuchslimit: voll ausgeschöpft → Profilbesuche sind gesperrt
  const quota = getLimits().daily.visit;
  for (let i = 0; i < quota; i++) db.prepare("INSERT INTO actions (type, ok, account_id) VALUES ('visit', 1, 1)").run();
  assert.equal(withAccount(1, () => canDo("visit")), false);
  assert.ok(withAccount(1, () => usage("visit")).today >= quota);
  db.prepare("DELETE FROM actions WHERE type = 'visit' AND account_id = 1").run();
  // Abmeldung in gemeinsamer Kampagne bleibt erhalten
  const camp = Number(db.prepare("INSERT INTO campaigns (name, steps_json, account_id) VALUES ('Merge', '[]', 1)").run().lastInsertRowid);
  const keep = mk({ first_name: "Uwe", last_name: "Unterschied" }), drop = mk({ first_name: "Uwe", last_name: "Unterschied" });
  db.prepare("INSERT INTO enrollments (campaign_id, contact_id, state) VALUES (?, ?, 'active')").run(camp, keep);
  db.prepare("INSERT INTO enrollments (campaign_id, contact_id, state) VALUES (?, ?, 'unsubscribed')").run(camp, drop);
  assert.equal(mergeContacts(keep, drop), true);
  assert.equal((db.prepare("SELECT state FROM enrollments WHERE contact_id = ?").get(keep) as { state: string }).state, "unsubscribed");
  // Sperre auf die Adresse des gelöschten Kontakts geht auf den Behaltenen über
  const { addRule } = await import("./blocklist/store.ts");
  const k2 = mk({ first_name: "Vera", last_name: "Eins", email: "vera-neu@example.org" }), d2 = mk({ first_name: "Vera", last_name: "Eins", email: "vera-alt@example.org" });
  addRule("person", "vera-alt@example.org");
  assert.equal(mergeContacts(k2, d2), true);
  assert.equal(get(k2).do_not_contact, 1);
  // Automatik führt nie über Konten hinweg zusammen
  const w = mk({ first_name: "Kai", last_name: "Konto", source: "waalaxy", account_id: 1 }), o = mk({ first_name: "Kai", last_name: "Konto", source: "", account_id: 2 });
  mergeDuplicates();
  assert.ok(get(w) && get(o), "beide Kontakte bleiben, jeder in seinem Konto");
});

test("Status-Regeln lassen Sperrlisten-Kontakte in Ruhe", async () => {
  const { addRule } = await import("./blocklist/store.ts");
  const b = mk({ company: "Statusfirma Sperre", replied_at: "2026-11-01 10:00:00" }), f = mk({ replied_at: "2026-11-01 10:00:00" });
  addRule("company", "Statusfirma Sperre");
  withAccount(1, () => care.applyRules());
  assert.equal(get(b).status, "");
  assert.equal(get(f).status, "replied");
});
