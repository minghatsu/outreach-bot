process.env.DATA_DIR = ".test-data/protection-" + process.pid;
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

const { db, setSetting, fixFalseWithdrawals } = await import("./db.ts");
const li = await import("./linkedin.ts");
const engine = await import("./engine.ts");
const prot = await import("./protection.ts");
const { dailyQuota, getLimits, DEFAULT_LIMITS } = await import("./limits.ts");
assert.match(process.env.DATA_DIR!, /\.test-data/);
after(() => rmSync(process.env.DATA_DIR!, { recursive: true, force: true }));

const calls: string[] = [];
let inviteDetail: string | undefined;
const baseDriver = {
  async visitProfile() { return { kind: "done" }; },
  async sendInvite(u: string, n?: string) { calls.push(`invite ${u} | ${n ?? ""}`); return { kind: "done", detail: inviteDetail }; },
  async withdrawInvite(u: string) { calls.push("withdraw " + u); return { kind: "done", detail: "zurückgezogen" }; },
  async isConnected() { return { kind: "done", connected: false }; },
  async sendMessage(u: string, t: string) { calls.push(`message ${u} | ${t}`); return { kind: "done" }; },
  async hasReplied() { return false; },
};
li.__setLinkedInDriver(baseDriver as any);

const allDay = { workingHours: { start: 0, end: 24, days: [0, 1, 2, 3, 4, 5, 6] } };
beforeEach(() => {
  for (const t of ["actions", "enrollments", "campaigns", "contacts"]) db.exec(`DELETE FROM ${t}`);
  calls.length = 0; inviteDetail = undefined; li.__setLinkedInDriver(baseDriver as any);
  engine.resume(); setSetting("limits", allDay); setSetting("protection", {}); prot.resetProtectionCache();
});

const contact = (n: string, extra = "") =>
  Number(db.prepare(`INSERT INTO contacts (first_name,last_name,linkedin_url${extra ? ",connection,invited_at" : ""}) VALUES (?,?,?${extra ? ",'pending',?" : ""})`)
    .run(...[n, "X", `https://www.linkedin.com/in/${n}/`, ...(extra ? [extra] : [])] as any).lastInsertRowid);
const campaign = (steps: unknown[]) => Number(db.prepare("INSERT INTO campaigns (name, steps_json) VALUES ('T',?)").run(JSON.stringify(steps)).lastInsertRowid);
const enroll = (cid: number, id: number) => db.prepare("INSERT INTO enrollments (campaign_id, contact_id, next_run_at) VALUES (?,?,datetime('now','-1 minutes'))").run(cid, id);
const ago = (d: number) => new Date(Date.now() - d * 86400000).toISOString().replace("T", " ").slice(0, 19);

function history(invited: number, accepted: number) {
  for (let i = 0; i < invited; i++) {
    const id = contact("h" + i);
    db.prepare("INSERT INTO actions (type, ok, contact_id, detail, at) VALUES ('invite',1,?,'ohne Notiz',?)").run(id, ago(10));
    if (i < accepted) db.prepare("INSERT INTO actions (type, ok, contact_id, detail, at) VALUES ('visit',1,?,'Einladung angenommen',?)").run(id, ago(5));
  }
}

test("fällt die Quote, sinkt das Einladungslimit mit Grund", () => {
  const base = dailyQuota(getLimits(), "invite");
  history(40, 20); prot.resetProtectionCache(); // 50 %
  assert.equal(dailyQuota(getLimits(), "invite"), base);
  db.exec("DELETE FROM actions"); db.exec("DELETE FROM contacts");
  history(40, 6); prot.resetProtectionCache(); // 15 %
  assert.equal(prot.inviteFactor(), 0.5);
  assert.ok(dailyQuota(getLimits(), "invite") < base);
  assert.match(prot.guardStatus().notes.join(" "), /Annahmequote 15 %/);
  db.exec("DELETE FROM actions"); db.exec("DELETE FROM contacts");
  history(40, 1); prot.resetProtectionCache();
  assert.equal(prot.inviteFactor(), 0.25);
});

test("zu wenig Daten bremst nicht", () => {
  history(5, 0); prot.resetProtectionCache();
  assert.equal(prot.inviteFactor(), 1);
});

test("alte Einladungen werden zurückgezogen, junge nicht", async () => {
  const old = contact("alt", ago(15)); const young = contact("jung", ago(2));
  const cands = prot.withdrawCandidates().map((c) => c.id);
  assert.deepEqual(cands, [old]);
  assert.equal(await engine.tick(), true);
  assert.deepEqual(calls, ["withdraw https://www.linkedin.com/in/alt/"]);
  const row = db.prepare("SELECT connection FROM contacts WHERE id=?");
  assert.equal((row.get(old) as any).connection, "withdrawn");
  assert.equal((row.get(young) as any).connection, "pending");
  assert.equal(prot.withdrawnToday(), 1);
});

test("Einladung am Listenende nicht gefunden: erledigt, aber nicht als zurückgezogen gezählt", async () => {
  const old = contact("weg", ago(20));
  li.__setLinkedInDriver({ ...baseDriver, async withdrawInvite() { return { kind: "done", detail: li.WITHDRAW_GONE }; } } as any);
  assert.equal(await engine.tick(), true);
  assert.equal(prot.withdrawnToday(), 0);
  assert.equal((db.prepare("SELECT connection FROM contacts WHERE id=?").get(old) as any).connection, "withdrawn");
});

test("Einladung nicht erreicht (skip): bleibt offen, ohne Zählung, nächster Kandidat kommt dran", async () => {
  engine.resetWithdrawSkips();
  const a = contact("a1", ago(30)); const b = contact("b1", ago(20));
  const seen: string[] = [];
  li.__setLinkedInDriver({ ...baseDriver, async withdrawInvite(u: string) {
    seen.push(u);
    return u.includes("a1") ? { kind: "skip", detail: "nicht erreicht" } : { kind: "done", detail: "zurückgezogen" };
  } } as any);
  await engine.tick(); await engine.tick();
  assert.deepEqual(seen, ["https://www.linkedin.com/in/a1/", "https://www.linkedin.com/in/b1/"]);
  const row = db.prepare("SELECT connection FROM contacts WHERE id=?");
  assert.equal((row.get(a) as any).connection, "pending");
  assert.equal((row.get(b) as any).connection, "withdrawn");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM actions WHERE ok=0").get()!.n, 0);
  engine.resetWithdrawSkips();
});

test("Korrektur: falsch als zurückgezogen markierte Einladungen werden wieder offen", () => {
  const c = contact("falsch", ago(20));
  db.prepare("UPDATE contacts SET connection='withdrawn' WHERE id=?").run(c);
  db.prepare("INSERT INTO actions (type, ok, detail, contact_id) VALUES ('withdraw',1,'Einladung nicht mehr in der Liste',?)").run(c);
  const real = contact("echt", ago(20));
  db.prepare("UPDATE contacts SET connection='withdrawn' WHERE id=?").run(real);
  db.prepare("INSERT INTO actions (type, ok, detail, contact_id) VALUES ('withdraw',1,'Einladung an X zurückgezogen',?)").run(real);
  assert.equal(fixFalseWithdrawals(), 1);
  const row = db.prepare("SELECT connection FROM contacts WHERE id=?");
  assert.equal((row.get(c) as any).connection, "pending");
  assert.equal((row.get(real) as any).connection, "withdrawn");
  assert.equal(prot.withdrawnToday(), 1);
});

test("Einladung merkt sich offen; zweite Kampagne lädt nicht nochmal ein", async () => {
  const c = contact("a");
  enroll(campaign([{ type: "invite" }]), c); enroll(campaign([{ type: "invite" }]), c);
  await engine.tick(); await engine.tick();
  assert.equal(calls.filter((x) => x.startsWith("invite")).length, 1);
  assert.equal((db.prepare("SELECT connection FROM contacts WHERE id=?").get(c) as any).connection, "pending");
  assert.equal(prot.openInvites(), 1);
});

test("offene Einladungen über dem Limit sperren neue", async () => {
  setSetting("protection", { maxOpenInvites: 20 });
  for (let i = 0; i < 20; i++) contact("o" + i, ago(1));
  const c = contact("neu");
  enroll(campaign([{ type: "invite" }]), c);
  assert.equal(await engine.tick(), false);
  assert.equal(calls.length, 0);
  assert.match(prot.guardStatus().notes.join(" "), /offene Einladungen/);
});

test("nie zweimal anschreiben: zweite Kampagne überspringt, Antwort stoppt alle", async () => {
  const c = contact("m");
  const k1 = campaign([{ type: "message", text: "Hi" }]), k2 = campaign([{ type: "message", text: "Hallo" }]);
  enroll(k1, c); enroll(k2, c);
  await engine.tick(); await engine.tick();
  assert.equal(calls.filter((x) => x.startsWith("message")).length, 1);
  const states = db.prepare("SELECT state, last_error FROM enrollments ORDER BY id").all() as any[];
  assert.deepEqual(states.map((s) => s.state).sort(), ["done", "skipped"]);
  assert.match(states.find((s) => s.state === "skipped").last_error, /anderen Kampagne/);
});

test("Antwort in einer Kampagne stoppt den Kontakt in allen", async () => {
  const c = contact("r");
  const k1 = campaign([{ type: "message", text: "1" }, { type: "message", text: "2" }]), k2 = campaign([{ type: "visit" }]);
  enroll(k1, c); enroll(k2, c);
  (li as any).__setLinkedInDriver({
    async visitProfile() { return { kind: "done" }; }, async sendInvite() { return { kind: "done" }; },
    async isConnected() { return { kind: "done", connected: false }; },
    async sendMessage() { return { kind: "done" }; }, async hasReplied() { return true; },
  });
  await engine.tick(); // message 1
  db.exec("UPDATE enrollments SET next_run_at = datetime('now','-1 minutes') WHERE campaign_id = " + k1);
  await engine.tick(); // message 2 -> Antwort erkannt
  const st = db.prepare("SELECT state FROM enrollments").all() as any[];
  assert.ok(st.every((s) => s.state === "replied" || s.state === "done"), JSON.stringify(st));
  assert.equal((db.prepare("SELECT state FROM enrollments WHERE campaign_id=?").get(k2) as any).state === "active", false);
});

test("Notiz-Limit: danach ohne Notiz, Zähler stimmt", async () => {
  setSetting("protection", { noteMonthlyLimit: 1 });
  inviteDetail = undefined;
  const a = contact("n1"), b = contact("n2");
  const k = campaign([{ type: "invite", note: "Hallo {{first_name}}" }]);
  enroll(k, a); enroll(k, b);
  await engine.tick(); await engine.tick();
  assert.match(calls[0], /\| Hallo/);
  assert.match(calls[1], /\| $/);
  assert.equal(prot.notesThisMonth(), 1);
});

test("Wächter nennt den Grund", () => {
  engine.pause("Test");
  assert.match(prot.guardStatus().reason, /Pausiert: Test/);
  engine.resume();
  setSetting("limits", { workingHours: { start: 0, end: 0.001, days: [] } });
  assert.match(prot.guardStatus({ loggedIn: false }).reason, /Planer läuft nicht|nicht bei LinkedIn angemeldet/);
  void DEFAULT_LIMITS;
});

test("Profil-Adressen mit Umlauten und Prozentkodierung gelten als gültig", () => {
  const ok = (u: string, want: string) => assert.equal(li.normalizeProfileUrl(u), want);
  ok("https://www.linkedin.com/in/jost-köllner/", "https://www.linkedin.com/in/jost-köllner/");
  ok("https://www.linkedin.com/in/jost-k%C3%B6llner-123/", "https://www.linkedin.com/in/jost-k%C3%B6llner-123/");
  ok("https://www.linkedin.com/in/jost-köllner", "https://www.linkedin.com/in/jost-köllner/");
  ok("https://linkedin.com/in/anna/?miniProfileUrn=x#y", "https://www.linkedin.com/in/anna/");
  for (const bad of ["", "https://www.linkedin.com/company/x/", "http://www.linkedin.com/in/x/", "https://evil.com/in/x/", "https://www.linkedin.com/in//"]) {
    assert.equal(li.normalizeProfileUrl(bad), null, bad);
  }
  assert.deepEqual(li.slugForms("jost-k%C3%B6llner").sort(), ["jost-k%C3%B6llner", "jost-köllner"].sort());
  assert.deepEqual(li.slugForms("jost-köllner").sort(), ["jost-k%C3%B6llner", "jost-köllner"].sort());
  assert.deepEqual(li.slugForms("a\"b"), ["a%22b"]);
});
